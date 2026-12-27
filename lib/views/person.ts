// Earlier Person projections are displayed only as labelled historical context.
// Phase 1 Holistic Person Synthesis (`synthesis:person_profile_v1`) is loaded strictly from
// append-only `observation(truth_layer='inferred')` and never merged into user/source truth.
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { captureSpecimen, education, note, objectRef, organisation, person, role } from "@/db/schema";
import { db, sql as directSql } from "@/lib/db";
import { postgresUserNoteReader } from "@/lib/notes/postgres-read";
import {
  PERSON_SYNTHESIS_FIELD_KEY,
  parseStoredPersonSynthesis,
  type PersonProfileSynthesis,
} from "@/lib/processing/synthesis-prompts";

export interface LoadedPersonSynthesis {
  id: string;
  recordedAt: string;
  bodyText: string;
  data: PersonProfileSynthesis;
  stale?: boolean;
}

export async function loadPerson(id: string, allowedPrincipals?: string[] | null) {
  const [p] = await db
    .select({
      id: person.id,
      name: person.name,
      headline: person.headline,
      about: person.about,
      location: person.location,
      photoUrl: person.photoUrl,
      firstCapturedAt: person.firstCapturedAt,
      lastProfileSyncAt: person.lastProfileSyncAt,
      synthesis: person.synthesis,
      profileUrl: person.profileUrl,
      archivedAt: objectRef.archivedAt,
      attentionTier: objectRef.attentionTier,
      promotedAt: objectRef.promotedAt,
      ownerPrincipalId: objectRef.ownerPrincipalId,
    })
    .from(person)
    .innerJoin(objectRef, eq(objectRef.id, person.id))
    .where(
      and(
        eq(person.id, id),
        eq(objectRef.kind, "person"),
        ...(allowedPrincipals?.length ? [inArray(objectRef.ownerPrincipalId, allowedPrincipals)] : []),
        sql`not exists(select 1 from public.object_alias a where a.former_object_id=${person.id})`,
      ),
    );
  if (!p) return null;

  const [notes, roles, schools, authoredNotes, specimenRows, synthesisRows, signalCounts] = await Promise.all([
    db.select({ id: note.id, body: note.body }).from(note).where(eq(note.personId, id)).orderBy(desc(note.createdAt)),
    db
      .select({
        id: role.id,
        title: role.title,
        company: organisation.displayName,
        startDate: role.startDate,
        startPrecision: role.startPrecision,
        endDate: role.endDate,
        endPrecision: role.endPrecision,
        isCurrent: role.isCurrent,
      })
      .from(role)
      .leftJoin(organisation, eq(role.organisationId, organisation.id))
      .where(eq(role.personId, id))
      .orderBy(asc(role.sortIndex)),
    db
      .select({
        id: education.id,
        school: education.school,
        degree: education.degree,
        fieldOfStudy: education.fieldOfStudy,
        startDate: education.startDate,
        startPrecision: education.startPrecision,
        endDate: education.endDate,
        endPrecision: education.endPrecision,
      })
      .from(education)
      .where(eq(education.personId, id))
      .orderBy(asc(education.sortIndex)),
    postgresUserNoteReader(directSql)(id),
    db
      .select({ snapshotId: captureSpecimen.snapshotId })
      .from(captureSpecimen)
      .where(and(eq(captureSpecimen.personId, id), eq(captureSpecimen.kind, "person")))
      .orderBy(desc(captureSpecimen.extractedAt))
      .limit(1),
    directSql<{ id: string; bodyText: string; structuredValue: unknown; recordedAt: string; headFingerprint: string | null }[]>`
      select o.id, o.body_text as "bodyText", o.structured_value as "structuredValue",
             to_char(o.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "recordedAt",
             h.input_fingerprint as "headFingerprint"
      from public.observation o
      join public.object_ref r on r.id = o.id and r.archived_at is null
      left join public.processing_head h on h.scope_key = 'enrich:object:' || o.subject_id::text
      where o.subject_id = ${id}
        and o.truth_layer = 'inferred'
        and o.field_key = ${PERSON_SYNTHESIS_FIELD_KEY}
        and not exists (select 1 from public.observation newer where newer.supersedes_id = o.id)
        and not exists (
          select 1 from public.observation_review rev
          where rev.observation_id = o.id and rev.decision = 'rejected'
        )
      order by o.recorded_at desc
      limit 1
    `.catch(() => []),
    directSql<{ skillCount: number; hasProfileSnapshot: boolean; linkedArtifactCount: number }[]>`
      select
        (select count(*)::int from public.skill s where s.person_id = ${id}) as "skillCount",
        exists(select 1 from public.snapshot sn where sn.person_id = ${id} and sn.capture_type = 'profile') as "hasProfileSnapshot",
        (
          select count(*)::int from public.artifact a
          join public.object_ref ar on ar.id = a.id and ar.archived_at is null
          where a.person_id = ${id}
             or exists(
               select 1 from public.relationship rel
               where rel.from_object_id = a.id and rel.to_object_id = ${id}
                 and rel.predicate = 'authored_by' and rel.state = 'active'
             )
        ) as "linkedArtifactCount"
    `.catch(() => [{ skillCount: 0, hasProfileSnapshot: false, linkedArtifactCount: 0 }]),
  ]);

  let holisticSynthesis: LoadedPersonSynthesis | null = null;
  const latestSynth = synthesisRows[0];
  if (latestSynth?.structuredValue) {
    const parsed = parseStoredPersonSynthesis(latestSynth.structuredValue);
    if (parsed) {
      const stale = Boolean(
        latestSynth.headFingerprint &&
          parsed.inputFingerprint &&
          latestSynth.headFingerprint !== parsed.inputFingerprint,
      );
      holisticSynthesis = {
        id: latestSynth.id,
        recordedAt: latestSynth.recordedAt,
        bodyText: latestSynth.bodyText,
        data: parsed.data,
        ...(stale ? { stale: true } : {}),
      };
    }
  }

  return {
    ...p,
    attentionTier: (p.attentionTier === "dormant" ? "dormant" : "stamped") as "stamped" | "dormant",
    specimenSnapshotId: specimenRows[0]?.snapshotId ?? null,
    holisticSynthesis,
    skillCount: signalCounts[0]?.skillCount ?? 0,
    hasProfileSnapshot: signalCounts[0]?.hasProfileSnapshot ?? false,
    linkedArtifactCount: signalCounts[0]?.linkedArtifactCount ?? 0,
    notes,
    roles,
    schools,
    authoredNotes,
  };
}

export type PersonView = NonNullable<Awaited<ReturnType<typeof loadPerson>>>;
