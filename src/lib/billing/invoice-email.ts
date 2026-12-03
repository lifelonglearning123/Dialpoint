import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/db/client";
import { agencies, clients } from "@/db/shared";
import { formatMinor } from "@/lib/billing/pricing";
import { emailCredsForAgency, ghlConfigured, sendGhlEmail } from "@/lib/email/ghl";
import { renderInvoiceEmail } from "@/lib/email/invoice-template";

/**
 * Email a paid invoice to the client from the agency's own address (GoHighLevel),
 * so clients receive every monthly invoice whatever the agency's Stripe email
 * settings are. Skips, with a log line, when there is nothing to send or nowhere
 * to send it; throws when the send itself fails, so the webhook lets Stripe retry.
 */
export async function emailPaidInvoice(clientId: string, inv: Stripe.Invoice) {
  if (!inv.amount_paid) return; // £0 invoices (e.g. a fully credited month) are not worth an email

  const [row] = await db
    .select({ clientName: clients.name, billingEmail: clients.billingEmail, agencyId: agencies.id, brandName: agencies.name, locale: agencies.locale })
    .from(clients)
    .innerJoin(agencies, eq(agencies.id, clients.agencyId))
    .where(eq(clients.id, clientId))
    .limit(1);
  if (!row) return;

  const to = row.billingEmail ?? inv.customer_email;
  if (!to) {
    console.warn(`[invoice-email] ${inv.id}: client ${clientId} has no billing email`);
    return;
  }
  const creds = await emailCredsForAgency(row.agencyId);
  if (!ghlConfigured(creds)) {
    console.warn(`[invoice-email] ${inv.id}: CRM email is not configured for agency ${row.agencyId}; invoice not emailed`);
    return;
  }

  const paidAt = inv.status_transitions?.paid_at ?? inv.created;
  const { subject, html } = renderInvoiceEmail({
    brandName: row.brandName,
    clientName: row.clientName,
    invoiceNumber: inv.number,
    amount: formatMinor(inv.amount_paid, inv.currency),
    paidOn: new Date(paidAt * 1000).toLocaleDateString(row.locale || "en-GB", { day: "numeric", month: "long", year: "numeric" }),
    hostedUrl: inv.hosted_invoice_url ?? null,
    pdfUrl: inv.invoice_pdf ?? null,
  });
  await sendGhlEmail(creds, { to, subject, html });
}
