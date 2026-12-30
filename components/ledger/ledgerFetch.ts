/**
 * GET a ledger API route. A 401 means the 8 hour unlock ran out while the page
 * was open: reload, and the page swaps itself for the PIN prompt.
 */
export async function ledgerFetch<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, cache: "no-store" });
  if (res.status === 401) {
    window.location.reload();
    throw new Error("The ledger locked. Enter your PIN again.");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? "Could not load the ledger.");
  }
  return res.json() as Promise<T>;
}
