import type { QueryResponse } from "./blocks";

export interface QueryProgressEvent {
  type: "stage";
  id: string;
  label: string;
  detail?: string;
  progress: number;
  elapsedMs: number;
}

export interface QueryDoneEvent {
  type: "done";
  elapsedMs: number;
  data: QueryResponse;
}

export interface QueryErrorEvent {
  type: "error";
  error: string;
}

export type QueryStreamEvent = QueryProgressEvent | QueryDoneEvent | QueryErrorEvent;
