/**
 * The monthly invoice email. Dependency-free on purpose: the app imports it
 * and so does scripts/billing/email-past-invoices.mjs (Node strips the types).
 */
function escape(s: string) {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

export function renderInvoiceEmail(opts: {
  brandName: string;
  clientName: string;
  invoiceNumber: string | null;
  amount: string;
  paidOn: string;
  hostedUrl: string | null;
  pdfUrl: string | null;
}) {
  const label = opts.invoiceNumber ? `invoice ${opts.invoiceNumber}` : "invoice";
  const subject = `Your ${opts.brandName} ${label} (${opts.amount})`;
  const button = (href: string, text: string, primary: boolean) =>
    `<a href="${escape(href)}" style="display:inline-block;margin:0 8px 8px 0;padding:10px 18px;border-radius:8px;font-size:14px;font-weight:600;text-decoration:none;${
      primary ? "background:#0f172a;color:#ffffff;" : "background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;"
    }">${escape(text)}</a>`;
  const links = [
    opts.pdfUrl ? button(opts.pdfUrl, "Download PDF", true) : "",
    opts.hostedUrl ? button(opts.hostedUrl, "View invoice online", !opts.pdfUrl) : "",
  ].join("");
  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f7f9;padding:32px 16px;"><tr><td align="center">
    <table role="presentation" width="520" cellspacing="0" cellpadding="0" style="background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
      <tr><td style="padding:24px 28px;border-bottom:1px solid #e2e8f0;"><div style="font-size:14px;color:#64748b;">${escape(opts.brandName)}</div></td></tr>
      <tr><td style="padding:28px;">
        <h1 style="margin:0 0 12px;font-size:20px;">Your ${escape(label)}</h1>
        <p style="margin:0 0 20px;color:#334155;line-height:1.5;">Hello ${escape(opts.clientName)}, thank you for your payment. Your invoice for your phone numbers and call usage is ready.</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 24px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;font-size:14px;">
          ${opts.invoiceNumber ? `<tr><td style="padding:12px 16px 0;color:#64748b;">Invoice</td><td style="padding:12px 16px 0;text-align:right;font-weight:600;">${escape(opts.invoiceNumber)}</td></tr>` : ""}
          <tr><td style="padding:12px 16px 0;color:#64748b;">Paid on</td><td style="padding:12px 16px 0;text-align:right;">${escape(opts.paidOn)}</td></tr>
          <tr><td style="padding:12px 16px;color:#64748b;">Amount paid</td><td style="padding:12px 16px;text-align:right;font-weight:600;">${escape(opts.amount)}</td></tr>
        </table>
        <div style="margin:0 0 16px;">${links}</div>
        <p style="margin:0;font-size:12px;color:#94a3b8;line-height:1.5;">Your card on file was charged automatically. You can see all your invoices on the Billing page of your account.</p>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
  return { subject, html };
}
