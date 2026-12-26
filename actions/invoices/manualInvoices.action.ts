"use server";

/**
 * actions/invoices/manualInvoices.action.ts
 *
 * Every read and write behind manual invoicing.
 *
 * ARENA ADMINS ONLY, without exception. Manual invoicing states what a customer
 * owes and creates a numbered tax document in Arena's name, which is money in
 * the sense utils/arena-auth.ts means it. Every function here calls
 * requireArenaAdmin() for itself rather than relying on the route gate, because
 * proxy.ts is an optimistic redirect and a direct POST to a server action never
 * passes through it.
 *
 * The one exception is listOrgManualInvoicesAction, the tenant read, which is
 * hard-scoped to the caller's own org from the session and can never be pointed
 * at another one.
 *
 * Note: this file is "use server", so it exports functions only. Shared types
 * live in lib/invoices/manual/config.ts.
 */

import { revalidatePath } from "next/cache";
import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/utils/db";
import { getDbOrgId } from "@/utils/tenant";
import {
  ArenaForbiddenError,
  getActorName,
  requireArenaAdmin,
} from "@/utils/arena-auth";
import {
  ManualInvoiceDocType,
  ManualInvoiceStatus,
  ManualTaxType,
  Prisma,
} from "@/generated/prisma";
import { getInvoiceIssuer, issuerIsConfigured } from "@/lib/invoices/tax/config";
import { resolvePlaceOfSupply } from "@/lib/invoices/tax/gst";
import {
  allocateSeriesNumber,
  releaseSeriesNumber,
  seriesFor,
} from "@/lib/invoices/tax/numbering";
import {
  billingPartySchema,
  chargePresetSchema,
  chargeTypeSchema,
  customFieldSchema,
  dueDateFor,
  fieldLabelKey,
  DRAFT_NUMBER_PLACEHOLDER,
  issueChecks,
  manualInvoiceSchema,
  type BillingPartyDefaults,
  type BillingPartyDetail,
  type BillingPartyOption,
  type ChargePresetOption,
  type ChargeTypeOption,
  type CustomerSearchResult,
  type CustomerSource,
  type InvoiceFieldLabelOption,
  type ManualInvoiceDetail,
  type ManualInvoiceInput,
  type ManualInvoiceListParams,
  type ManualInvoicePage,
} from "@/lib/invoices/manual/config";
import {
  buildManualInvoiceDocument,
  computeManualMoney,
  manualInvoiceInclude,
  ManualInvoiceBuildError,
} from "@/lib/invoices/manual/build";
import {
  getBillingParty,
  getBillingPartyLink,
  getManualInvoiceDetail,
  getManualInvoicesPage,
  getOrgManualInvoicesPage,
  listChargePresets,
  listChargeTypes,
  searchBillingParties,
  searchInvoiceCustomers,
  searchIssuedInvoices,
} from "@/lib/invoices/manual/queries";
import {
  renderManualInvoicePdf,
  uploadManualInvoicePdf,
} from "@/lib/invoices/manual/pdf/render";
import { sendManualInvoiceEmail } from "@/lib/invoices/manual/email";
import { ensureManualInvoicePdf } from "@/lib/invoices/manual/pdf/ensure";

const ARENA_PATH = "/arena-dashboard/invoices";
const TENANT_PATH = "/invoices";

type ActionResult<T = undefined> =
  | ({ ok: true } & (T extends undefined ? object : { data: T }))
  | { ok: false; error: string };

function firstIssue(error: { issues: { message: string }[] }): string {
  return error.issues[0]?.message ?? "Check the form and try again.";
}

/**
 * One place turns a thrown error into something a person can read. A
 * ManualInvoiceBuildError names a real, actionable problem with the invoice and
 * is safe to show; anything else is a bug and goes to Sentry with a generic
 * message, because leaking a Prisma error into a toast tells the admin nothing
 * and tells everyone else too much.
 */
function toMessage(error: unknown, location: string, fallback: string): string {
  if (error instanceof ArenaForbiddenError) return error.message;
  if (error instanceof ManualInvoiceBuildError) return error.message;
  Sentry.captureException(error, { tags: { location } });
  return fallback;
}

function revalidateBoth() {
  revalidatePath(ARENA_PATH);
  revalidatePath(TENANT_PATH);
}

// ===========================================================================
// READS
// ===========================================================================

export async function listManualInvoicesAction(
  params: ManualInvoiceListParams,
): Promise<ManualInvoicePage> {
  await requireArenaAdmin();
  return getManualInvoicesPage(params);
}

/** Tenant: the caller org's own manual invoices. Org id comes from the session. */
export async function listOrgManualInvoicesAction(
  params: ManualInvoiceListParams,
): Promise<ManualInvoicePage> {
  const orgId = await getDbOrgId();
  return getOrgManualInvoicesPage(orgId, params);
}

export async function getManualInvoiceAction(
  id: string,
): Promise<ManualInvoiceDetail | null> {
  await requireArenaAdmin();
  return getManualInvoiceDetail(id);
}

export async function searchBillingPartiesAction(
  query?: string,
): Promise<BillingPartyOption[]> {
  await requireArenaAdmin();
  return searchBillingParties(query);
}

/** Billing parties, signed-up orgs and BAs' clients, in one list. */
export async function searchInvoiceCustomersAction(
  query?: string,
): Promise<CustomerSearchResult[]> {
  await requireArenaAdmin();
  return searchInvoiceCustomers(query);
}

/**
 * Turn a signed-up org or a business associate's client into a billing party.
 *
 * Copies their details ONCE and records the link, so the same company is never
 * on the billing list twice. Idempotent: adopting an org that has already been
 * adopted returns the existing party rather than making a second one, which is
 * what makes it safe to call straight from the picker without checking first.
 *
 * The copy is deliberate rather than a live join. A tax invoice is a statement
 * about a moment, and an org that corrects its address next month must not
 * silently change what an invoice already issued to them says. The link is kept
 * for reporting and so the invoice reaches their dashboard; it is not a source
 * the document reads through.
 */
export async function adoptCustomerAction(
  source: CustomerSource,
  id: string,
): Promise<ActionResult<BillingPartyOption>> {
  try {
    const { userId } = await requireArenaAdmin();

    if (source === "PARTY") {
      const existing = await getBillingParty(id);
      if (!existing) return { ok: false, error: "That customer no longer exists." };
      return { ok: true, data: existing };
    }

    const already = await prisma.billingParty.findFirst({
      where: {
        deletedAt: null,
        ...(source === "ORG" ? { orgId: id } : { clientId: id }),
      },
      include: { org: { select: { name: true, companyName: true } } },
    });
    if (already) return { ok: true, data: toOption(already) };

    const issuer = getInvoiceIssuer();

    const draft =
      source === "ORG"
        ? await orgAsParty(id, issuer.stateCode)
        : await clientAsParty(id, issuer.stateCode);

    if (!draft) return { ok: false, error: "That customer no longer exists." };

    const created = await prisma.billingParty.create({
      data: {
        ...draft,
        createdById: userId,
        createdByName: await getActorName(userId),
      },
      include: { org: { select: { name: true, companyName: true } } },
    });

    revalidatePath(ARENA_PATH);
    return { ok: true, data: toOption(created) };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "adoptCustomerAction",
        "Could not add that customer. Try again.",
      ),
    };
  }
}

type PartyWithOrg = Prisma.BillingPartyGetPayload<{
  include: { org: { select: { name: true; companyName: true } } };
}>;

function toOption(row: PartyWithOrg): BillingPartyOption {
  return {
    id: row.id,
    kind: row.kind,
    legalName: row.legalName,
    tradeName: row.tradeName,
    gstin: row.gstin,
    city: row.city,
    state: row.state,
    stateCode: row.stateCode,
    email: row.email,
    orgId: row.orgId,
    orgName: row.org?.companyName ?? row.org?.name ?? null,
  };
}

/**
 * The state code comes from the GSTIN where there is one, because the GSTIN
 * carries the registered state and cannot be a typo that survives the checksum.
 * The seller fallback is NOT stored: it is a rendering decision, not a fact
 * about this customer, and persisting it would make a guess look certain.
 */
function resolveStoredStateCode(
  gstin: string | null,
  state: string | null,
  sellerStateCode: string,
): string | null {
  const place = resolvePlaceOfSupply({
    gstin,
    stateName: state,
    sellerStateCode,
  });
  return place.source === "sellerFallback" ? null : place.code;
}

async function orgAsParty(id: string, sellerStateCode: string) {
  const org = await prisma.org.findFirst({
    where: { id, deletedAt: null },
  });
  if (!org) return null;

  return {
    legalName: org.companyName ?? org.name,
    tradeName: org.companyName && org.companyName !== org.name ? org.name : null,
    gstin: org.gstin,
    contactName: org.contactName,
    email: org.email,
    phone: org.phone,
    addressLine1: org.addressLine1,
    city: org.city,
    state: org.state,
    stateCode: resolveStoredStateCode(org.gstin, org.state, sellerStateCode),
    postalCode: org.postalCode,
    country: org.country ?? "India",
    orgId: org.id,
  };
}

async function clientAsParty(id: string, sellerStateCode: string) {
  const client = await prisma.client.findFirst({
    where: { id, deletedAt: null },
  });
  if (!client) return null;

  return {
    legalName: client.companyName,
    gstin: client.gstin,
    contactName: client.contactName,
    email: client.email,
    phone: client.phone,
    addressLine1: client.addressLine1,
    city: client.city,
    state: client.state,
    stateCode: resolveStoredStateCode(client.gstin, client.state, sellerStateCode),
    postalCode: client.postalCode,
    country: client.country ?? "India",
    clientId: client.id,
    // Deliberately NOT linked to the BA's org. The client is the party being
    // billed; linking them to their business associate's org would put this
    // invoice in the BA's dashboard, which is somebody else's bill.
  };
}

export async function getBillingPartyAction(
  id: string,
): Promise<BillingPartyDetail | null> {
  await requireArenaAdmin();
  return getBillingParty(id);
}

export async function listChargeTypesAction(): Promise<ChargeTypeOption[]> {
  await requireArenaAdmin();
  return listChargeTypes();
}

export async function listChargePresetsAction(): Promise<ChargePresetOption[]> {
  await requireArenaAdmin();
  return listChargePresets();
}

export async function searchIssuedInvoicesAction(query?: string) {
  await requireArenaAdmin();
  return searchIssuedInvoices(query);
}

/**
 * Existing orgs and clients, so a new billing party can be linked to one rather
 * than duplicating a customer who is already on the platform.
 */
export async function searchLinkTargetsAction(query?: string): Promise<{
  orgs: Array<{ id: string; label: string; sublabel: string | null }>;
  clients: Array<{ id: string; label: string; sublabel: string | null }>;
}> {
  await requireArenaAdmin();
  const q = query?.trim();

  const [orgs, clients] = await Promise.all([
    prisma.org.findMany({
      where: {
        deletedAt: null,
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: "insensitive" } },
                { companyName: { contains: q, mode: "insensitive" } },
                { email: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, name: true, companyName: true, email: true },
    }),
    prisma.client.findMany({
      where: {
        deletedAt: null,
        ...(q
          ? {
              OR: [
                { companyName: { contains: q, mode: "insensitive" } },
                { email: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        companyName: true,
        email: true,
        org: { select: { name: true, companyName: true } },
      },
    }),
  ]);

  return {
    orgs: orgs.map((o) => ({
      id: o.id,
      label: o.companyName ?? o.name,
      sublabel: o.email,
    })),
    clients: clients.map((c) => ({
      id: c.id,
      label: c.companyName,
      sublabel: c.org?.companyName ?? c.org?.name ?? null,
    })),
  };
}

// ===========================================================================
// BILLING PARTIES
// ===========================================================================

/**
 * Create a party from inside the invoice form, without leaving it.
 *
 * The state code is resolved from the GSTIN when one is given, because the GSTIN
 * carries the registered state and cannot be a typo that survives the checksum,
 * whereas a hand-picked state can. See resolvePlaceOfSupply.
 */
export async function createBillingPartyAction(
  input: unknown,
): Promise<ActionResult<BillingPartyOption>> {
  try {
    const { userId } = await requireArenaAdmin();
    const parsed = billingPartySchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };

    const v = parsed.data;
    const issuer = getInvoiceIssuer();
    const place = resolvePlaceOfSupply({
      gstin: v.gstin,
      stateCode: v.stateCode,
      stateName: v.state,
      sellerStateCode: issuer.stateCode,
    });

    const created = await prisma.billingParty.create({
      data: {
        ...v,
        // Only stamp a resolved code when it came from something the customer
        // actually told us. The seller fallback is a rendering decision, not a
        // fact about this party, and storing it would make a guess look certain.
        stateCode:
          place.source === "sellerFallback" ? v.stateCode ?? null : place.code,
        createdById: userId,
        createdByName: await getActorName(userId),
      },
      include: { org: { select: { name: true, companyName: true } } },
    });

    revalidatePath(ARENA_PATH);
    return { ok: true, data: toOption(created) };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "createBillingPartyAction",
        "Could not save the customer. Try again.",
      ),
    };
  }
}

/**
 * Correct a customer's details from the customers page.
 *
 * Resolves the state code the same way createBillingPartyAction does, because a
 * GSTIN corrected here has to move the place of supply with it. A party whose
 * GSTIN was fixed but whose state code still said the old thing would keep
 * splitting tax under the wrong heads, silently, on every future invoice.
 *
 * ALREADY-ISSUED INVOICES DO NOT MOVE. Every document snapshots the party onto
 * itself at issue time and the PDF is stored, not re-rendered, so editing here
 * changes what the NEXT invoice prints and nothing that has already reached a
 * customer. That is the correct behaviour for a tax document and the reason
 * this screen is safe to hand to whoever answers the phone.
 *
 * The org and client links are not editable here. Pointing a party at a
 * different account is what adoptCustomerAction does, deliberately and once;
 * letting a text form do it would let a typo re-file somebody's billing history
 * under another company.
 */
export async function updateBillingPartyAction(
  id: string,
  input: unknown,
): Promise<ActionResult<BillingPartyOption>> {
  try {
    await requireArenaAdmin();
    const parsed = billingPartySchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };

    // The links are dropped from whatever was posted rather than trusted.
    // Prisma treats undefined as "leave this column alone", so an edit can
    // never re-point a party at a different account. See the note above.
    const v = { ...parsed.data, orgId: undefined, clientId: undefined };

    const issuer = getInvoiceIssuer();
    const place = resolvePlaceOfSupply({
      gstin: v.gstin,
      stateCode: v.stateCode,
      stateName: v.state,
      sellerStateCode: issuer.stateCode,
    });

    const updated = await prisma.billingParty.update({
      where: { id, deletedAt: null },
      data: {
        ...v,
        // Only stamp a resolved code when it came from something the customer
        // actually told us. See createBillingPartyAction.
        stateCode:
          place.source === "sellerFallback" ? v.stateCode ?? null : place.code,
      },
      include: { org: { select: { name: true, companyName: true } } },
    });

    revalidateCustomers(id);
    return { ok: true, data: toOption(updated) };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "updateBillingPartyAction",
        "Could not update the customer. Try again.",
      ),
    };
  }
}

// ===========================================================================
// CUSTOMERS
// ===========================================================================
//
// The customers page, /arena-dashboard/invoices/customers. Until it existed a
// BillingParty could only be reached through the invoice form's picker, which
// meant a wrong GSTIN could not be corrected without starting an invoice.

const CUSTOMERS_PATH = "/arena-dashboard/invoices/customers";

function revalidateCustomers(id?: string) {
  revalidatePath(ARENA_PATH);
  revalidatePath(CUSTOMERS_PATH);
  if (id) revalidatePath(`${CUSTOMERS_PATH}/${id}`);
}

/**
 * Copy the linked org's or client's current details back onto the party.
 *
 * The link is a snapshot on purpose (see adoptCustomerAction): a tax invoice
 * states what was true when it was issued, and a customer correcting their
 * address must not silently rewrite one. The cost of that is drift, and this is
 * the deliberate, admin-pressed way to clear it — never automatic, and never on
 * read.
 *
 * Only the fields that actually differ are written, and only from a source row
 * that still exists. Invoices already issued keep what they printed.
 */
export async function refreshBillingPartyFromLinkAction(
  id: string,
): Promise<ActionResult<{ updated: number }>> {
  try {
    await requireArenaAdmin();

    const link = await getBillingPartyLink(id);
    if (!link) {
      return { ok: false, error: "This customer is not linked to an account." };
    }
    if (!link.present) {
      return {
        ok: false,
        error: "That account no longer exists, so there is nothing to copy.",
      };
    }
    if (link.drift.length === 0) {
      return { ok: true, data: { updated: 0 } };
    }

    const data: Prisma.BillingPartyUpdateInput = {};
    for (const field of link.drift) {
      data[field.field] = field.theirs;
    }

    // A new GSTIN moves the place of supply with it, the same as a hand edit.
    const gstinChange = link.drift.find((d) => d.field === "gstin");
    if (gstinChange) {
      const issuer = getInvoiceIssuer();
      const place = resolvePlaceOfSupply({
        gstin: gstinChange.theirs,
        stateName: link.drift.find((d) => d.field === "state")?.theirs ?? null,
        sellerStateCode: issuer.stateCode,
      });
      if (place.source !== "sellerFallback") data.stateCode = place.code;
    }

    await prisma.billingParty.update({ where: { id }, data });

    revalidateCustomers(id);
    return { ok: true, data: { updated: link.drift.length } };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "refreshBillingPartyFromLinkAction",
        "Could not copy their details. Try again.",
      ),
    };
  }
}

/**
 * Remove a customer from the list.
 *
 * A soft delete, and REFUSED outright once anything has been invoiced to them.
 * Every issued invoice snapshots the party onto itself so the documents would
 * survive, but the party is what the invoice detail page reads to say who was
 * billed, and a customer list you can empty of people who owe money is a list
 * nobody can trust. A drafts-only party is fair game: nothing was ever claimed.
 */
export async function deleteBillingPartyAction(
  id: string,
): Promise<ActionResult> {
  try {
    await requireArenaAdmin();

    const issued = await prisma.manualInvoice.count({
      where: {
        billingPartyId: id,
        deletedAt: null,
        status: { not: ManualInvoiceStatus.DRAFT },
      },
    });

    if (issued > 0) {
      return {
        ok: false,
        error: `This customer has ${issued} issued ${issued === 1 ? "invoice" : "invoices"}, so they cannot be removed. Correct their details instead.`,
      };
    }

    await prisma.billingParty.update({
      where: { id },
      data: { deletedAt: new Date() },
    });

    revalidateCustomers(id);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "deleteBillingPartyAction",
        "Could not remove the customer. Try again.",
      ),
    };
  }
}

// ===========================================================================
// CATALOG
// ===========================================================================

/** Add a charge type from inside the picker, when nothing matches what was typed. */
export async function createChargeTypeAction(
  input: unknown,
): Promise<ActionResult<ChargeTypeOption>> {
  try {
    await requireArenaAdmin();
    const parsed = chargeTypeSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };

    const existing = await prisma.chargeType.findUnique({
      where: { code: parsed.data.code },
      select: { id: true },
    });
    if (existing) {
      return { ok: false, error: "A charge with that code already exists." };
    }

    const created = await prisma.chargeType.create({
      data: { ...parsed.data, isSystem: false },
    });

    revalidatePath(ARENA_PATH);

    return {
      ok: true,
      data: {
        id: created.id,
        code: created.code,
        label: created.label,
        description: created.description,
        sacCode: created.sacCode,
        defaultRatePercent: created.defaultRatePercent.toNumber(),
        defaultReimbursement: created.defaultReimbursement,
        applicability: created.applicability,
        sortOrder: created.sortOrder,
      },
    };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "createChargeTypeAction",
        "Could not add the charge. Try again.",
      ),
    };
  }
}

/**
 * Save a custom field label so the next invoice offers it. Idempotent: saving a
 * label that already exists (ignoring case and spacing) returns that one.
 */
export async function createInvoiceFieldLabelAction(
  label: string,
): Promise<ActionResult<InvoiceFieldLabelOption>> {
  try {
    const { userId } = await requireArenaAdmin();
    const parsed = customFieldSchema.shape.label.safeParse(label);
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };

    const clean = parsed.data.replace(/\s+/g, " ");
    const saved = await prisma.invoiceFieldLabel.upsert({
      where: { key: fieldLabelKey(clean) },
      update: {},
      create: {
        label: clean,
        key: fieldLabelKey(clean),
        createdByName: await getActorName(userId),
      },
      select: { id: true, label: true },
    });

    return { ok: true, data: saved };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "createInvoiceFieldLabelAction",
        "Could not save the label. It is still used on this invoice.",
      ),
    };
  }
}

/**
 * Stop suggesting a saved label. Invoices keep the label as plain text, so this
 * changes no invoice, issued or draft.
 */
export async function deleteInvoiceFieldLabelAction(
  id: string,
): Promise<ActionResult> {
  try {
    await requireArenaAdmin();
    await prisma.invoiceFieldLabel.deleteMany({ where: { id } });
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "deleteInvoiceFieldLabelAction",
        "Could not remove the label. Try again.",
      ),
    };
  }
}

export async function saveChargePresetAction(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    const { userId } = await requireArenaAdmin();
    const parsed = chargePresetSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };

    const { name, description, mode, lines } = parsed.data;

    // Upsert on the name: saving a preset twice under one name means "replace
    // it", which is what an admin refining a bundle expects.
    const saved = await prisma.chargePreset.upsert({
      where: { name },
      create: {
        name,
        description: description ?? null,
        mode: mode ?? null,
        lines: lines as unknown as Prisma.InputJsonValue,
        createdById: userId,
        createdByName: await getActorName(userId),
      },
      update: {
        description: description ?? null,
        mode: mode ?? null,
        lines: lines as unknown as Prisma.InputJsonValue,
        deletedAt: null,
      },
      select: { id: true },
    });

    revalidatePath(ARENA_PATH);
    return { ok: true, data: { id: saved.id } };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "saveChargePresetAction",
        "Could not save the preset. Try again.",
      ),
    };
  }
}

export async function deleteChargePresetAction(
  id: string,
): Promise<ActionResult> {
  try {
    await requireArenaAdmin();
    await prisma.chargePreset.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
    revalidatePath(ARENA_PATH);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "deleteChargePresetAction",
        "Could not delete the preset. Try again.",
      ),
    };
  }
}

// ===========================================================================
// THE INVOICE
// ===========================================================================

/**
 * Create or replace a draft.
 *
 * Consignments and charges are DELETED AND REWRITTEN rather than diffed. The
 * form is a single editable document where rows are added, removed and
 * reordered freely, and a diff would need stable client-side ids for rows that
 * do not exist server-side yet. Rewriting is correct by construction and the
 * row counts here are tiny. Cascades handle the children.
 *
 * Refuses to touch anything that is not a DRAFT. An issued invoice is frozen,
 * and this is the check that makes that true rather than merely intended.
 */
export async function saveManualInvoiceAction(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    const { userId } = await requireArenaAdmin();
    const parsed = manualInvoiceSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };

    const v = parsed.data;

    if (id) {
      const existing = await prisma.manualInvoice.findFirst({
        where: { id, deletedAt: null },
        select: { status: true },
      });
      if (!existing) return { ok: false, error: "That invoice no longer exists." };
      if (existing.status !== ManualInvoiceStatus.DRAFT) {
        return {
          ok: false,
          error:
            "This invoice has been issued. Save the change as a correction instead.",
        };
      }
    }

    const prepared = await prepareInvoiceWrite(v);
    if (!prepared.ok) return prepared;
    const { party, issuer, scalar, children } = prepared.data;


    const savedId = await prisma.$transaction(async (tx) => {
      const invoiceId = id
        ? (
            await tx.manualInvoice.update({
              where: { id },
              data: { ...scalar, consignments: { deleteMany: {} } },
              select: { id: true },
            })
          ).id
        : (
            await tx.manualInvoice.create({
              data: {
                ...scalar,
                createdById: userId,
                createdByName: await getActorName(userId),
              },
              select: { id: true },
            })
          ).id;

      await tx.manualInvoice.update({
        where: { id: invoiceId },
        data: { consignments: children },
      });

      // Running totals for the list. Not authoritative: the issue path and the
      // PDF both recompute from the rows. A cache that disagreed with the
      // document would only ever be visible in the list, which is the least
      // harmful place for it and still worth keeping honest.
      const fresh = await tx.manualInvoice.findUniqueOrThrow({
        where: { id: invoiceId },
        include: manualInvoiceInclude,
      });
      const { money } = computeManualMoney(fresh, issuer.stateCode);

      await tx.manualInvoice.update({
        where: { id: invoiceId },
        data: {
          taxableValue: money.taxableValue,
          cgstAmount: money.cgstAmount,
          sgstAmount: money.sgstAmount,
          igstAmount: money.igstAmount,
          totalTax: money.totalTax,
          reimbursements: money.reimbursements,
          total: money.total,
        },
      });

      return invoiceId;
    });

    // Remember what this customer was billed with, so the next invoice to them
    // opens most of the way filled in.
    await rememberPartyDefaults(party.id, v);

    revalidatePath(ARENA_PATH);
    return { ok: true, data: { id: savedId } };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "saveManualInvoiceAction",
        "Could not save the invoice. Try again.",
      ),
    };
  }
}

/**
 * Everything a save writes, derived from the validated input: the party, the
 * scalar columns and the consignment and charge rows to create. Shared by the
 * draft save and the correction of an issued invoice, so the two can never
 * store the same form differently.
 */
async function prepareInvoiceWrite(v: ManualInvoiceInput) {
  const party = await prisma.billingParty.findFirst({
    where: { id: v.billingPartyId, deletedAt: null },
    select: { id: true, orgId: true, gstin: true, stateCode: true, state: true },
  });
  if (!party) {
    return { ok: false as const, error: "Choose a customer for this invoice." };
  }

  const issueDate = new Date(v.issueDate);
  const dueDate = v.dueDate
    ? new Date(v.dueDate)
    : dueDateFor(v.paymentTerms, issueDate);

  const issuer = getInvoiceIssuer();
  const place = v.placeOfSupplyCode
    ? { code: v.placeOfSupplyCode, name: null as string | null }
    : (() => {
        const r = resolvePlaceOfSupply({
          gstin: party.gstin,
          stateCode: party.stateCode,
          stateName: party.state,
          sellerStateCode: issuer.stateCode,
        });
        return { code: r.code, name: r.name };
      })();

  const scalar = {
    billingPartyId: party.id,
    // Denormalised so the tenant list can be scoped without walking through
    // the party, and so unlinking a party from its org later does not
    // retroactively hide invoices that org has already seen.
    orgId: party.orgId,
    docType: v.docType,
    relatedInvoiceId: v.relatedInvoiceId ?? null,
    mode: v.mode,
    csbCategory: v.csbCategory ?? null,
    issueDate,
    dueDate,
    paymentTerms: v.paymentTerms ?? null,
    reference: v.reference ?? null,
    currency: v.currency,
    taxMode: v.taxMode,
    reverseCharge: v.reverseCharge,
    showSacCode: v.showSacCode,
    placeOfSupplyCode: place.code,
    placeOfSupplyName: place.name,
    irn: v.irn ?? null,
    irnAckNo: v.irnAckNo ?? null,
    irnAckDate: v.irnAckDate ? new Date(v.irnAckDate) : null,
    irnQrData: v.irnQrData ?? null,
    notes: v.notes ?? null,
    termsOverride: v.termsOverride ?? null,
  };

  const children = {
    create: v.consignments.map((c, index) => ({
      sortOrder: index,
      awbNumber: c.awbNumber ?? null,
      mawbNumber: c.mawbNumber ?? null,
      trackingNumber: c.trackingNumber ?? null,
      bookingDate: c.bookingDate ? new Date(c.bookingDate) : null,
      pickupDate: c.pickupDate ? new Date(c.pickupDate) : null,
      origin: c.origin ?? null,
      originPostalCode: c.originPostalCode ?? null,
      originCity: c.originCity ?? null,
      originState: c.originState ?? null,
      originCountry: c.originCountry ?? null,
      destination: c.destination ?? null,
      destinationPostalCode: c.destinationPostalCode ?? null,
      destinationCity: c.destinationCity ?? null,
      destinationState: c.destinationState ?? null,
      destinationCountry: c.destinationCountry ?? null,
      serviceType: c.serviceType ?? null,
      productType: c.productType ?? null,
      parcelType: c.parcelType ?? null,
      shipMode: c.shipMode ?? null,
      originPort: c.originPort ?? null,
      destinationPort: c.destinationPort ?? null,
      flightNumber: c.flightNumber ?? null,
      airlineName: c.airlineName ?? null,
      forwarderName: c.forwarderName ?? null,
      subAgent: c.subAgent ?? null,
      pieces: c.pieces ?? null,
      grossWeightKg: c.grossWeightKg ?? null,
      chargeableWeightKg: c.chargeableWeightKg ?? null,
      boxCount: c.boxCount ?? null,
      palletCount: c.palletCount ?? null,
      cartonCount: c.cartonCount ?? null,
      goodsDescription: c.goodsDescription ?? null,
      hsnCode: c.hsnCode ?? null,
      particulars: c.particulars ?? null,
      exportInvoiceNo: c.exportInvoiceNo ?? null,
      referenceNo: c.referenceNo ?? null,
      shipperName: c.shipperName ?? null,
      consigneeName: c.consigneeName ?? null,
      containerNumber: c.containerNumber ?? null,
      jobNumber: c.jobNumber ?? null,
      // Json column: an empty list is stored as null, not [].
      customFields:
        c.customFields.length > 0
          ? (c.customFields as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
      notes: c.notes ?? null,
      charges: {
        create: c.charges.map((charge, chargeIndex) => ({
          sortOrder: chargeIndex,
          chargeTypeId: charge.chargeTypeId ?? null,
          label: charge.label,
          sacCode: charge.sacCode,
          rate: charge.rate,
          quantity: charge.quantity,
          amount: charge.amount,
          discount: charge.discount,
          ratePercent: charge.ratePercent,
          // The chosen tax type wins, and the stored flag follows it, so the
          // two columns can never disagree about a pure agent line.
          reimbursement: charge.taxType
            ? charge.taxType === ManualTaxType.PURE_AGENT
            : charge.reimbursement,
          taxType: charge.taxType ?? null,
          notes: charge.notes ?? null,
        })),
      },
    })),
  };

  return { ok: true as const, data: { party, issuer, scalar, children } };
}

/**
 * Swap an invoice's scalar columns and replace all of its consignment and
 * charge rows, inside the caller's transaction.
 */
async function replaceInvoiceRows(
  tx: Prisma.TransactionClient,
  id: string,
  write: Pick<
    Extract<Awaited<ReturnType<typeof prepareInvoiceWrite>>, { ok: true }>["data"],
    "scalar" | "children"
  >,
) {
  await tx.manualInvoice.update({
    where: { id },
    data: { ...write.scalar, consignments: { deleteMany: {} } },
  });
  await tx.manualInvoice.update({
    where: { id },
    data: { consignments: write.children },
  });
}

/**
 * Best-effort. A failure here costs the next invoice a few pre-filled fields
 * and nothing else, so it must never fail the save that just succeeded.
 */
async function rememberPartyDefaults(
  partyId: string,
  v: {
    currency: string;
    taxMode: BillingPartyDefaults["taxMode"];
    paymentTerms?: string | null;
    mode: BillingPartyDefaults["mode"];
    csbCategory?: string | null;
    consignments: Array<{ charges: Array<{ label: string }> }>;
  },
): Promise<void> {
  try {
    const labels = [
      ...new Set(v.consignments.flatMap((c) => c.charges.map((ch) => ch.label))),
    ].slice(0, 20);

    const defaults: BillingPartyDefaults = {
      currency: v.currency,
      taxMode: v.taxMode,
      paymentTerms: v.paymentTerms ?? undefined,
      mode: v.mode,
      csbCategory: v.csbCategory ?? null,
      chargeTypeCodes: labels,
    };

    await prisma.billingParty.update({
      where: { id: partyId },
      data: { defaults: defaults as unknown as Prisma.InputJsonValue },
    });
  } catch (error) {
    Sentry.captureException(error, {
      tags: { location: "rememberPartyDefaults" },
      extra: { partyId },
    });
  }
}

/**
 * Render a draft to a PDF and hand it back, without numbering or storing it.
 *
 * ── WHY THIS RENDERS THE REAL TEMPLATE ──────────────────────────────────────
 * The point of a preview is to answer "is this what the customer will get",
 * and an HTML approximation of the document answers a different, easier
 * question. So this calls buildManualInvoiceDocument and the same renderer the
 * issue path calls, with two differences and only two: the number is a
 * placeholder, and `draft` marks the page. Everything else, including the
 * money, the roll-up and the layout, is byte-for-byte what issuing produces.
 *
 * ── WHY IT PREVIEWS A SAVED ROW RATHER THAN THE FORM ────────────────────────
 * The caller saves the draft first, exactly as issuing does. Rendering
 * unsaved form state would mean a second path from payload to document that
 * could drift from the stored one, and the whole reason the money engine is a
 * single pure module is to not have two of anything.
 *
 * Nothing is uploaded and no counter is touched, so this is free to call as
 * often as anybody likes.
 */
export async function previewManualInvoiceAction(
  id: string,
): Promise<ActionResult<{ pdf: string; fileName: string }>> {
  try {
    await requireArenaAdmin();

    const invoice = await prisma.manualInvoice.findFirst({
      where: { id, deletedAt: null },
      include: manualInvoiceInclude,
    });
    if (!invoice) return { ok: false, error: "That invoice no longer exists." };

    // An issued invoice previews under its real number: at that point the
    // document is the document, and pretending otherwise would be a lie in the
    // other direction.
    const issued = !!invoice.invoiceNumber;

    const { data } = buildManualInvoiceDocument(invoice, {
      invoiceNumber: invoice.invoiceNumber ?? DRAFT_NUMBER_PLACEHOLDER,
      cancelled: invoice.status === ManualInvoiceStatus.CANCELLED,
      draft: !issued,
    });

    const rendered = await renderManualInvoicePdf(data);

    return {
      ok: true,
      data: {
        // Base64 rather than a stored file. A preview that leaves a URL behind
        // is a preview somebody can forward, and this one is explicitly not an
        // invoice yet.
        pdf: rendered.buffer.toString("base64"),
        fileName: rendered.fileName,
      },
    };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "previewManualInvoiceAction",
        "Could not build the preview. Try again.",
      ),
    };
  }
}

/**
 * Issue a draft: allocate the serial, freeze the snapshots, render the PDF,
 * upload it, and make the row immutable.
 *
 * ── WHY THE RENDER IS OUTSIDE THE TRANSACTION ───────────────────────────────
 * The counter row is locked from the moment the number is taken until the
 * transaction that took it commits. This used to hold that lock across the
 * render and the upload, which was defensible only while manual invoices had a
 * counter of their own: the row was one no booking ever touched, so the lock
 * could not delay a customer.
 *
 * Since 2026-08-24 both paths share one counter, and that reasoning is gone
 * with it. A shared row held for seconds is every booking invoice in that
 * window queueing behind an admin's PDF render and timing out. So the number is
 * taken in its own tiny transaction, committed, and the slow work happens
 * outside. The body of the function has the full trade written out.
 *
 * The money is verified BEFORE anything is allocated, so an invoice that does
 * not add up fails without ever reaching the counter.
 *
 * One thing this leaks: an upload that succeeds and is then followed by a failed
 * persist leaves an orphaned file on UploadThing. That is garbage, not
 * corruption, and the invoice stays a draft that can be issued again.
 */
export async function issueManualInvoiceAction(
  id: string,
): Promise<ActionResult<{ invoiceNumber: string; fileUrl: string }>> {
  try {
    await requireArenaAdmin();

    if (!issuerIsConfigured()) {
      return {
        ok: false,
        error:
          "Arena's own invoice details are not filled in yet. Set the INVOICE_ISSUER_* variables before issuing anything.",
      };
    }

    const invoice = await prisma.manualInvoice.findFirst({
      where: { id, deletedAt: null },
      include: manualInvoiceInclude,
    });
    if (!invoice) return { ok: false, error: "That invoice no longer exists." };
    if (invoice.status !== ManualInvoiceStatus.DRAFT) {
      return { ok: false, error: "This invoice has already been issued." };
    }
    if (!invoice.consignments.some((c) => c.charges.length > 0)) {
      return {
        ok: false,
        error: "Add at least one charge before issuing this invoice.",
      };
    }

    // Dry run: proves the money adds up and the document builds, before the
    // counter is touched. buildManualInvoiceDocument throws on a broken
    // invariant, which toMessage passes through verbatim.
    buildManualInvoiceDocument(invoice, { invoiceNumber: "PREFLIGHT" });

    const series = seriesFor(
      invoice.docType === ManualInvoiceDocType.CREDIT_NOTE,
    );

    // ── THREE STEPS, NOT ONE TRANSACTION ────────────────────────────────────
    // This used to allocate, render, upload and persist inside a single 60
    // second transaction. That was safe while manual invoices had a counter to
    // themselves: the row it locked was one nothing else touched.
    //
    // It is not safe now that the counter is shared. A lock held across a PDF
    // render and a network upload is a lock held across seconds, and every
    // booking invoice generated in that window would queue behind it and time
    // its own short transaction out. So: take the number and COMMIT, do the
    // slow work outside any transaction, then persist.
    //
    // The cost of that is a window in which a number is spent on a document
    // that never got written. It is closed two ways. The preflight above has
    // already built this exact document once, so a build that was going to
    // throw has thrown before anything was allocated; and the catch below hands
    // the number back when nothing else has taken one since. Neither is
    // airtight, and that is the accepted trade: a rare gap in the series is a
    // question at assessment, whereas a booking that cannot be invoiced is a
    // shipment that cannot be released.
    const allocated = await prisma.$transaction(async (tx) =>
      allocateSeriesNumber(tx, series, invoice.issueDate),
    );

    let result: { invoiceNumber: string; fileUrl: string };

    try {
      const { data, money } = buildManualInvoiceDocument(invoice, {
        invoiceNumber: allocated.invoiceNumber,
      });

      const rendered = await renderManualInvoicePdf(data);
      const uploaded = await uploadManualInvoicePdf(rendered);

      await prisma.$transaction(async (tx) => {
        await tx.manualInvoice.update({
          where: { id },
          data: {
            invoiceNumber: allocated.invoiceNumber,
            financialYear: allocated.financialYear,
            status: ManualInvoiceStatus.ISSUED,
            issuedAt: new Date(),

            placeOfSupplyCode: data.placeOfSupplyCode,
            placeOfSupplyName: data.placeOfSupplyName,

            taxableValue: money.taxableValue,
            cgstAmount: money.cgstAmount,
            sgstAmount: money.sgstAmount,
            igstAmount: money.igstAmount,
            totalTax: money.totalTax,
            reimbursements: money.reimbursements,
            total: money.total,
            taxNote: data.taxNote,

            sellerSnapshot: data.seller as unknown as Prisma.InputJsonValue,
            buyerSnapshot: data.buyer as unknown as Prisma.InputJsonValue,
            consignmentSnapshot:
              data.consignments as unknown as Prisma.InputJsonValue,
            lineItems: data.lineItems as unknown as Prisma.InputJsonValue,

            fileUrl: uploaded.fileUrl,
            fileKey: uploaded.fileKey,
            fileName: uploaded.fileName,
            fileSize: uploaded.fileSize,
            mimeType: uploaded.mimeType,
          },
        });
      });

      result = {
        invoiceNumber: allocated.invoiceNumber,
        fileUrl: uploaded.fileUrl,
      };
    } catch (error) {
      // Best effort, and never allowed to mask the real failure. Succeeds only
      // while ours is still the highest number in the series; see
      // releaseSeriesNumber for why it refuses to do anything otherwise.
      try {
        await prisma.$transaction(async (tx) =>
          releaseSeriesNumber(
            tx,
            series,
            allocated.financialYear,
            allocated.sequence,
          ),
        );
      } catch {
        // Swallowed on purpose. The invoice is still a draft and can be issued
        // again; the only casualty is one number in the series.
      }
      throw error;
    }

    revalidateBoth();
    return { ok: true, data: result };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "issueManualInvoiceAction",
        // Not "nothing was numbered" any more. The number is taken before the
        // render now, and handed back only when nothing else has claimed one
        // since, so the honest promise is about the invoice rather than the
        // counter: it is still a draft and issuing again is safe.
        "Could not issue the invoice. It is still a draft; try again.",
      ),
    };
  }
}

// ---------------------------------------------------------------------------
// Correcting an issued invoice
// ---------------------------------------------------------------------------
//
// An issued or paid invoice with a mistake in it is corrected in place, under
// the SAME number. The version it replaces is filed as a ManualInvoiceRevision
// first (its figures, its snapshots and a link to its PDF), so every copy a
// customer may already hold can still be produced.
//
// What cannot change, and why:
//   - the customer. Billing somebody else is a different invoice; cancel this
//     one and raise a new one.
//   - the month of the invoice date. The number carries it (ARN + MMYY), and a
//     date that moved to another month would make the number claim a month the
//     document no longer does. Any day within the same month is fine.
//   - the document type, and for a credit note the invoice it is raised against.
//
// Status is untouched: a paid invoice stays paid.

/** "2026-09" for a date, as the month reads in India. */
function istMonth(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(date);
}

const REVISABLE: ManualInvoiceStatus[] = [
  ManualInvoiceStatus.ISSUED,
  ManualInvoiceStatus.PAID,
];

/**
 * The reason a correction is refused, or null when it may go ahead. Checked
 * before anything is written, and again inside the transaction against the row
 * as it stands then, so a concurrent cancel cannot slip through.
 */
function revisionRefusal(
  existing: {
    status: ManualInvoiceStatus;
    invoiceNumber: string | null;
    billingPartyId: string;
    docType: ManualInvoiceDocType;
    relatedInvoiceId: string | null;
    issueDate: Date;
  },
  v: ManualInvoiceInput,
): string | null {
  if (!existing.invoiceNumber || !REVISABLE.includes(existing.status)) {
    return existing.status === ManualInvoiceStatus.CANCELLED
      ? "A cancelled invoice cannot be edited."
      : "Only an issued or paid invoice can be corrected here.";
  }
  if (v.billingPartyId !== existing.billingPartyId) {
    return "The customer on an issued invoice cannot change. Cancel it and raise a new one instead.";
  }
  if (
    v.docType !== existing.docType ||
    (v.relatedInvoiceId ?? null) !== existing.relatedInvoiceId
  ) {
    return "The document type and the invoice it corrects cannot change.";
  }
  if (istMonth(new Date(v.issueDate)) !== istMonth(existing.issueDate)) {
    return `The invoice date has to stay in the same month, because ${existing.invoiceNumber} carries it.`;
  }
  if (!issueChecks.hasCharges(v.consignments)) {
    return "An issued invoice has to bill something. Add at least one charge.";
  }
  return null;
}

/**
 * Correct an issued or paid invoice under its existing number.
 *
 * One transaction, holding only this invoice's rows: file the current version
 * as a revision, replace the rows, rebuild the document with the same number,
 * render and upload the new PDF, and point the invoice at it. Unlike issuing,
 * no shared counter is touched, so holding the transaction across the render
 * delays nobody else. A failure anywhere rolls the whole thing back and the
 * invoice is exactly as it was; the only possible leftover is an uploaded file
 * nothing points at.
 */
export async function reviseManualInvoiceAction(
  id: string,
  input: unknown,
): Promise<ActionResult<{ invoiceNumber: string; revision: number }>> {
  try {
    const { userId } = await requireArenaAdmin();
    const parsed = manualInvoiceSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
    const v = parsed.data;

    const existing = await prisma.manualInvoice.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) return { ok: false, error: "That invoice no longer exists." };

    const refusal = revisionRefusal(existing, v);
    if (refusal) return { ok: false, error: refusal };

    const prepared = await prepareInvoiceWrite(v);
    if (!prepared.ok) return prepared;

    const actorName = await getActorName(userId);

    const result = await prisma.$transaction(
      async (tx) => {
        const current = await tx.manualInvoice.findFirstOrThrow({
          where: { id, deletedAt: null },
        });
        const late = revisionRefusal(current, v);
        if (late) throw new RevisionRefusedError(late);

        const invoiceNumber = current.invoiceNumber as string;
        const revision = current.revisionCount + 1;

        // The version being replaced, exactly as it stands.
        await tx.manualInvoiceRevision.create({
          data: {
            invoiceId: id,
            revision,
            issueDate: current.issueDate,
            taxableValue: current.taxableValue,
            totalTax: current.totalTax,
            total: current.total,
            sellerSnapshot: current.sellerSnapshot ?? Prisma.JsonNull,
            buyerSnapshot: current.buyerSnapshot ?? Prisma.JsonNull,
            consignmentSnapshot: current.consignmentSnapshot ?? Prisma.JsonNull,
            lineItems: current.lineItems ?? Prisma.JsonNull,
            fileUrl: current.fileUrl,
            fileKey: current.fileKey,
            fileName: current.fileName,
            supersededById: userId,
            supersededByName: actorName,
          },
        });

        await replaceInvoiceRows(tx, id, prepared.data);

        const fresh = await tx.manualInvoice.findUniqueOrThrow({
          where: { id },
          include: manualInvoiceInclude,
        });
        const { data, money } = buildManualInvoiceDocument(fresh, {
          invoiceNumber,
        });

        const rendered = await renderManualInvoicePdf(data);
        const uploaded = await uploadManualInvoicePdf(rendered);

        await tx.manualInvoice.update({
          where: { id },
          data: {
            placeOfSupplyCode: data.placeOfSupplyCode,
            placeOfSupplyName: data.placeOfSupplyName,

            taxableValue: money.taxableValue,
            cgstAmount: money.cgstAmount,
            sgstAmount: money.sgstAmount,
            igstAmount: money.igstAmount,
            totalTax: money.totalTax,
            reimbursements: money.reimbursements,
            total: money.total,
            taxNote: data.taxNote,

            sellerSnapshot: data.seller as unknown as Prisma.InputJsonValue,
            buyerSnapshot: data.buyer as unknown as Prisma.InputJsonValue,
            consignmentSnapshot:
              data.consignments as unknown as Prisma.InputJsonValue,
            lineItems: data.lineItems as unknown as Prisma.InputJsonValue,

            fileUrl: uploaded.fileUrl,
            fileKey: uploaded.fileKey,
            fileName: uploaded.fileName,
            fileSize: uploaded.fileSize,
            mimeType: uploaded.mimeType,

            revisionCount: revision,
            revisedAt: new Date(),
            revisedByName: actorName,
          },
        });

        return { invoiceNumber, revision };
      },
      { maxWait: 10_000, timeout: 60_000 },
    );

    revalidateBoth();
    return { ok: true, data: result };
  } catch (error) {
    if (error instanceof RevisionRefusedError) {
      return { ok: false, error: error.message };
    }
    return {
      ok: false,
      error: toMessage(
        error,
        "reviseManualInvoiceAction",
        "Could not save the correction. The invoice is unchanged; try again.",
      ),
    };
  }
}

class RevisionRefusedError extends Error {}

/** Carries a rendered preview out of a transaction that must not commit. */
class PreviewRollback extends Error {
  constructor(readonly result: { pdf: string; fileName: string }) {
    super("preview rollback");
  }
}

/**
 * Preview a correction to an issued invoice without saving it.
 *
 * A draft's preview saves first and renders the stored rows. An issued invoice
 * cannot do that, because saving IS the correction. So this writes the edited
 * rows inside a transaction, builds and renders the document from them through
 * the same path the correction uses, and then throws to roll the writes back.
 * The customer's invoice is never touched, and the preview is still rendered
 * from stored rows rather than from a second path from form to document.
 */
export async function previewManualInvoiceRevisionAction(
  id: string,
  input: unknown,
): Promise<ActionResult<{ pdf: string; fileName: string }>> {
  try {
    await requireArenaAdmin();
    const parsed = manualInvoiceSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };
    const v = parsed.data;

    const existing = await prisma.manualInvoice.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) return { ok: false, error: "That invoice no longer exists." };
    const refusal = revisionRefusal(existing, v);
    if (refusal) return { ok: false, error: refusal };

    const prepared = await prepareInvoiceWrite(v);
    if (!prepared.ok) return prepared;

    try {
      await prisma.$transaction(
        async (tx) => {
          await replaceInvoiceRows(tx, id, prepared.data);
          const fresh = await tx.manualInvoice.findUniqueOrThrow({
            where: { id },
            include: manualInvoiceInclude,
          });
          const { data } = buildManualInvoiceDocument(fresh, {
            invoiceNumber: existing.invoiceNumber as string,
          });
          const rendered = await renderManualInvoicePdf(data);
          throw new PreviewRollback({
            pdf: rendered.buffer.toString("base64"),
            fileName: rendered.fileName,
          });
        },
        { maxWait: 10_000, timeout: 60_000 },
      );
    } catch (error) {
      if (error instanceof PreviewRollback) {
        return { ok: true, data: error.result };
      }
      throw error;
    }

    // Unreachable: the transaction always throws.
    return { ok: false, error: "Could not build the preview. Try again." };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "previewManualInvoiceRevisionAction",
        "Could not build the preview. Try again.",
      ),
    };
  }
}


/**
 * Copy an invoice into a fresh draft.
 *
 * The single biggest time saver on a repeat customer: everything but the number,
 * the dates and the PDF comes across, so what is left is the AWB and the
 * amounts. Deliberately does NOT copy the IRN, which belongs to exactly one
 * document, or the cancellation.
 */
export async function duplicateManualInvoiceAction(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  try {
    const { userId } = await requireArenaAdmin();

    const source = await prisma.manualInvoice.findFirst({
      where: { id, deletedAt: null },
      include: manualInvoiceInclude,
    });
    if (!source) return { ok: false, error: "That invoice no longer exists." };

    const issueDate = new Date();
    const dueDate = dueDateFor(source.paymentTerms, issueDate);

    const created = await prisma.manualInvoice.create({
      data: {
        billingPartyId: source.billingPartyId,
        orgId: source.orgId,
        // Always a fresh tax invoice. Duplicating a credit note into another
        // credit note would carry over the invoice it reverses, which is never
        // what the second one reverses.
        docType: ManualInvoiceDocType.TAX_INVOICE,
        mode: source.mode,
        csbCategory: source.csbCategory,
        issueDate,
        dueDate,
        paymentTerms: source.paymentTerms,
        currency: source.currency,
        taxMode: source.taxMode,
        reverseCharge: source.reverseCharge,
        showSacCode: source.showSacCode,
        placeOfSupplyCode: source.placeOfSupplyCode,
        placeOfSupplyName: source.placeOfSupplyName,
        notes: source.notes,
        termsOverride: source.termsOverride,
        createdById: userId,
        createdByName: await getActorName(userId),
        consignments: {
          create: source.consignments.map((c, index) => ({
            sortOrder: index,
            awbNumber: c.awbNumber,
            mawbNumber: c.mawbNumber,
            trackingNumber: c.trackingNumber,
            bookingDate: c.bookingDate,
            pickupDate: c.pickupDate,
            origin: c.origin,
            originPostalCode: c.originPostalCode,
            originCity: c.originCity,
            originState: c.originState,
            originCountry: c.originCountry,
            destination: c.destination,
            destinationPostalCode: c.destinationPostalCode,
            destinationCity: c.destinationCity,
            destinationState: c.destinationState,
            destinationCountry: c.destinationCountry,
            serviceType: c.serviceType,
            productType: c.productType,
            parcelType: c.parcelType,
            shipMode: c.shipMode,
            originPort: c.originPort,
            destinationPort: c.destinationPort,
            flightNumber: c.flightNumber,
            airlineName: c.airlineName,
            forwarderName: c.forwarderName,
            subAgent: c.subAgent,
            pieces: c.pieces,
            grossWeightKg: c.grossWeightKg,
            chargeableWeightKg: c.chargeableWeightKg,
            boxCount: c.boxCount,
            palletCount: c.palletCount,
            cartonCount: c.cartonCount,
            goodsDescription: c.goodsDescription,
            hsnCode: c.hsnCode,
            particulars: c.particulars,
            exportInvoiceNo: c.exportInvoiceNo,
            referenceNo: c.referenceNo,
            shipperName: c.shipperName,
            consigneeName: c.consigneeName,
            containerNumber: c.containerNumber,
            jobNumber: c.jobNumber,
            customFields: c.customFields ?? Prisma.JsonNull,
            notes: c.notes,
            charges: {
              create: c.charges.map((charge, chargeIndex) => ({
                sortOrder: chargeIndex,
                chargeTypeId: charge.chargeTypeId,
                label: charge.label,
                sacCode: charge.sacCode,
                rate: charge.rate,
                quantity: charge.quantity,
                amount: charge.amount,
                discount: charge.discount,
                ratePercent: charge.ratePercent,
                reimbursement: charge.reimbursement,
                taxType: charge.taxType,
                notes: charge.notes,
              })),
            },
          })),
        },
      },
      select: { id: true },
    });

    revalidatePath(ARENA_PATH);
    return { ok: true, data: { id: created.id } };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "duplicateManualInvoiceAction",
        "Could not duplicate the invoice. Try again.",
      ),
    };
  }
}

/**
 * Open a credit note against an issued invoice, pre-filled with its lines.
 *
 * An admin then deletes or reduces whatever is not being credited and issues it,
 * which is the correction path for an invoice that is already frozen.
 */
export async function createCreditNoteAction(
  invoiceId: string,
): Promise<ActionResult<{ id: string }>> {
  try {
    const { userId } = await requireArenaAdmin();

    const source = await prisma.manualInvoice.findFirst({
      where: { id: invoiceId, deletedAt: null },
      include: manualInvoiceInclude,
    });
    if (!source) return { ok: false, error: "That invoice no longer exists." };
    if (source.status === ManualInvoiceStatus.DRAFT) {
      return {
        ok: false,
        error: "That invoice has not been issued, so edit it instead.",
      };
    }
    if (source.docType === ManualInvoiceDocType.CREDIT_NOTE) {
      return { ok: false, error: "You cannot credit a credit note." };
    }

    const existing = await prisma.manualInvoice.findFirst({
      where: {
        relatedInvoiceId: invoiceId,
        docType: ManualInvoiceDocType.CREDIT_NOTE,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (existing) {
      return { ok: true, data: { id: existing.id } };
    }

    const created = await prisma.manualInvoice.create({
      data: {
        billingPartyId: source.billingPartyId,
        orgId: source.orgId,
        docType: ManualInvoiceDocType.CREDIT_NOTE,
        relatedInvoiceId: source.id,
        mode: source.mode,
        csbCategory: source.csbCategory,
        issueDate: new Date(),
        currency: source.currency,
        taxMode: source.taxMode,
        reverseCharge: source.reverseCharge,
        showSacCode: source.showSacCode,
        placeOfSupplyCode: source.placeOfSupplyCode,
        placeOfSupplyName: source.placeOfSupplyName,
        reference: source.invoiceNumber,
        createdById: userId,
        createdByName: await getActorName(userId),
        consignments: {
          create: source.consignments.map((c, index) => ({
            sortOrder: index,
            awbNumber: c.awbNumber,
            origin: c.origin,
            destination: c.destination,
            serviceType: c.serviceType,
            pieces: c.pieces,
            grossWeightKg: c.grossWeightKg,
            chargeableWeightKg: c.chargeableWeightKg,
            goodsDescription: c.goodsDescription,
            hsnCode: c.hsnCode,
            charges: {
              create: c.charges.map((charge, chargeIndex) => ({
                sortOrder: chargeIndex,
                chargeTypeId: charge.chargeTypeId,
                label: charge.label,
                sacCode: charge.sacCode,
                rate: charge.rate,
                quantity: charge.quantity,
                amount: charge.amount,
                discount: charge.discount,
                ratePercent: charge.ratePercent,
                reimbursement: charge.reimbursement,
                taxType: charge.taxType,
              })),
            },
          })),
        },
      },
      select: { id: true },
    });

    revalidatePath(ARENA_PATH);
    return { ok: true, data: { id: created.id } };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "createCreditNoteAction",
        "Could not start a credit note. Try again.",
      ),
    };
  }
}

export async function setManualInvoicePaidAction(
  id: string,
  paid: boolean,
): Promise<ActionResult> {
  try {
    const { userId } = await requireArenaAdmin();

    const invoice = await prisma.manualInvoice.findFirst({
      where: { id, deletedAt: null },
      select: { status: true },
    });
    if (!invoice) return { ok: false, error: "That invoice no longer exists." };
    if (invoice.status === ManualInvoiceStatus.DRAFT) {
      return { ok: false, error: "Issue the invoice before marking it paid." };
    }
    if (invoice.status === ManualInvoiceStatus.CANCELLED) {
      return { ok: false, error: "This invoice has been cancelled." };
    }

    await prisma.manualInvoice.update({
      where: { id },
      data: paid
        ? {
            status: ManualInvoiceStatus.PAID,
            paidAt: new Date(),
            paidById: userId,
            paidByName: await getActorName(userId),
          }
        : {
            status: ManualInvoiceStatus.ISSUED,
            paidAt: null,
            paidById: null,
            paidByName: null,
          },
    });

    revalidateBoth();
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "setManualInvoicePaidAction",
        "Could not update the invoice. Try again.",
      ),
    };
  }
}

/**
 * Void an issued invoice. The number and the PDF survive: an issued serial
 * cannot be withdrawn from existence, and a hole where one used to be is worse
 * than a document marked cancelled.
 */
export async function cancelManualInvoiceAction(
  id: string,
  reason: string,
): Promise<ActionResult> {
  try {
    await requireArenaAdmin();

    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      return { ok: false, error: "Say why this invoice is being cancelled." };
    }

    const invoice = await prisma.manualInvoice.findFirst({
      where: { id, deletedAt: null },
      select: { status: true },
    });
    if (!invoice) return { ok: false, error: "That invoice no longer exists." };
    if (invoice.status === ManualInvoiceStatus.DRAFT) {
      return { ok: false, error: "Delete the draft instead of cancelling it." };
    }

    await prisma.manualInvoice.update({
      where: { id },
      data: {
        status: ManualInvoiceStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelledReason: trimmed.slice(0, 500),
      },
    });

    revalidateBoth();
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "cancelManualInvoiceAction",
        "Could not cancel the invoice. Try again.",
      ),
    };
  }
}

/** Drafts only. An issued invoice is never deleted; it is cancelled or credited. */
export async function deleteManualInvoiceDraftAction(
  id: string,
): Promise<ActionResult> {
  try {
    await requireArenaAdmin();

    const invoice = await prisma.manualInvoice.findFirst({
      where: { id, deletedAt: null },
      select: { status: true },
    });
    if (!invoice) return { ok: false, error: "That invoice no longer exists." };
    if (invoice.status !== ManualInvoiceStatus.DRAFT) {
      return {
        ok: false,
        error:
          "An issued invoice cannot be deleted. Cancel it or raise a credit note.",
      };
    }

    await prisma.manualInvoice.delete({ where: { id } });

    revalidatePath(ARENA_PATH);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "deleteManualInvoiceDraftAction",
        "Could not delete the draft. Try again.",
      ),
    };
  }
}

/**
 * Email the issued PDF to the customer.
 *
 * `lastSentAt` is written only when Resend accepted the message, so the list can
 * honestly say whether the customer has actually been sent their invoice rather
 * than whether somebody once pressed the button.
 */
export async function emailManualInvoiceAction(
  id: string,
  toOverride?: string,
): Promise<ActionResult<{ sentTo: string }>> {
  try {
    await requireArenaAdmin();

    const invoice = await prisma.manualInvoice.findFirst({
      where: { id, deletedAt: null },
      include: { billingParty: true },
    });
    if (!invoice) return { ok: false, error: "That invoice no longer exists." };
    if (invoice.status === ManualInvoiceStatus.DRAFT) {
      return { ok: false, error: "Issue the invoice before sending it." };
    }
    // A bulk-imported invoice has no PDF until somebody needs one. Sending it
    // is needing one.
    const pdf = await ensureManualInvoicePdf(invoice.id);

    const to = (toOverride ?? invoice.billingParty.email ?? "").trim();
    if (!to) {
      return {
        ok: false,
        error: "This customer has no email address. Add one, or type one to send to.",
      };
    }

    const sent = await sendManualInvoiceEmail({
      to,
      invoiceNumber: invoice.invoiceNumber ?? "",
      partyName: invoice.billingParty.legalName,
      total: invoice.total.toNumber(),
      currency: invoice.currency,
      dueDate: invoice.dueDate,
      docType: invoice.docType,
      fileUrl: pdf.fileUrl,
      fileName: pdf.fileName,
    });

    if (!sent) {
      return { ok: false, error: "The email could not be sent. Try again." };
    }

    await prisma.manualInvoice.update({
      where: { id },
      data: { lastSentAt: new Date(), lastSentTo: to },
    });

    revalidatePath(ARENA_PATH);
    return { ok: true, data: { sentTo: to } };
  } catch (error) {
    return {
      ok: false,
      error: toMessage(
        error,
        "emailManualInvoiceAction",
        "Could not send the invoice. Try again.",
      ),
    };
  }
}
