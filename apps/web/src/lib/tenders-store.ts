import "server-only";
import { randomUUID } from "node:crypto";
import { atomicUpdate, readJsonDoc } from "./storage";

/**
 * Project marketplace: a client publishes a project brief; verified service
 * providers bid on it. Admin approves projects before they go live. Bids are
 * sealed: visible to the project owner and admins only (bid count is public).
 * KV/file-backed — free, no external services.
 *
 * Optional feature module — enable per project if you need a tender/bid flow.
 */
export type TenderStatus = "pending" | "open" | "awarded" | "closed";

export interface BlueprintLine {
  label: string;
  detail: string;
  min: number;
  max: number;
}

export interface Tender {
  id: string;
  ownerId: string;
  ownerName: string;
  title: string;
  description: string;
  /** Free-text location (city / region). */
  location: string;
  /** Generic project category. */
  category: string;
  /** Free-form tags (services / scopes of work). */
  tags: string[];
  lines: BlueprintLine[];
  totalMin: number;
  totalMax: number;
  status: TenderStatus;
  createdAt: string;
}

export interface Bid {
  id: string;
  tenderId: string;
  businessId: string;
  company: string;
  trade: string;
  amount: number;
  timelineWeeks?: number;
  message: string;
  createdAt: string;
}

const TENDERS = "tenders.json";
const BIDS = "bids.json";

async function readJson<T>(file: string): Promise<T[]> {
  return readJsonDoc<T[]>(file, []);
}

// ---- tenders ----
export async function createTender(
  input: Omit<Tender, "id" | "status" | "createdAt">,
): Promise<Tender> {
  const tender: Tender = {
    ...input,
    id: randomUUID(),
    status: "pending",
    createdAt: new Date().toISOString(),
  };
  return atomicUpdate<Tender[], Tender>(TENDERS, [], tenders => ({ next: [...tenders, tender], result: tender }));
}

export async function listTenders(filter?: { status?: TenderStatus; ownerId?: string }): Promise<Tender[]> {
  let tenders = await readJson<Tender>(TENDERS);
  if (filter?.status) tenders = tenders.filter((t) => t.status === filter.status);
  if (filter?.ownerId) tenders = tenders.filter((t) => t.ownerId === filter.ownerId);
  return tenders.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getTender(id: string): Promise<Tender | null> {
  return (await readJson<Tender>(TENDERS)).find((t) => t.id === id) ?? null;
}

export async function setTenderStatus(id: string, status: TenderStatus): Promise<boolean> {
  return atomicUpdate<Tender[], boolean>(TENDERS, [], tenders => ({
    next: tenders.map(tender => tender.id === id ? { ...tender, status } : tender),
    result: tenders.some(tender => tender.id === id),
  }));
}

// ---- bids ----
export async function addBid(input: Omit<Bid, "id" | "createdAt">): Promise<Bid | null> {
  const bid: Bid = { ...input, id: randomUUID(), createdAt: new Date().toISOString() };
  // A repeat from the same business replaces its prior bid atomically.
  return atomicUpdate<Bid[], Bid>(BIDS, [], bids => ({
    next: [...bids.filter(existing => existing.tenderId !== bid.tenderId || existing.businessId !== bid.businessId), bid],
    result: bid,
  }));
}

export async function bidsForTender(tenderId: string): Promise<Bid[]> {
  return (await readJson<Bid>(BIDS))
    .filter((b) => b.tenderId === tenderId)
    .sort((a, b) => a.amount - b.amount);
}

export async function bidsByBusiness(businessId: string): Promise<Bid[]> {
  return (await readJson<Bid>(BIDS))
    .filter((b) => b.businessId === businessId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function bidCount(tenderId: string): Promise<number> {
  return (await bidsForTender(tenderId)).length;
}
