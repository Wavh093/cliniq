// Shared document header and styles for generated clinical documents (sick notes,
// referral letters, prescriptions). When the practice has uploaded a
// letterhead image in web Settings we print it full-width across the top;
// otherwise we fall back to the text header used previously.

export interface LetterheadParams {
  letterhead: string | null;   // base64 data URL, or null
  practiceName: string;
  practiceNumber: string | null;
  dateText: string;            // already-formatted date string
}

/** Generate a 6-character reference suffix from date + random */
export function genRefSuffix(): string {
  const chars = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let s = '';
  for (let i = 0; i < 3; i++) {
    s += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return s;
}

/** HTML for the top-of-page header. Safe to interpolate into a document body. */
export function letterheadHeader(p: LetterheadParams): string {
  if (p.letterhead && p.letterhead.startsWith('data:')) {
    return `<div class="lhimg">
      <img src="${p.letterhead}" alt="letterhead" style="width:100%;height:auto;max-height:200px;object-fit:contain;display:block;">
      <div class="lhdate">${p.dateText}</div>
    </div>`;
  }
  return `<div class="lh">
    <div>
      <div class="pn">${p.practiceName}</div>
      <div class="ps">Professional Dental Care</div>
      ${p.practiceNumber ? `<p style="margin:2px 0;font-size:12px;color:#6b7280">Practice No: ${p.practiceNumber}</p>` : ''}
    </div>
    <div class="dd">${p.dateText}</div>
  </div>`;
}

/** Refined CSS for letterhead and document styling. Append to the doc <style>. */
export const LETTERHEAD_CSS = `
  /* Letterhead image variant */
  .lhimg{border-bottom:2px solid #0a4a5c;margin-bottom:32px;padding-bottom:16px;}
  .lhdate{font-size:13px;color:#6b7280;text-align:right;margin-top:10px;letter-spacing:0.3px;}

  /* Letterhead text variant */
  .lh{display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:18px;border-bottom:2px solid #0a4a5c;margin-bottom:32px;}
  .pn{font-size:24px;font-weight:700;color:#0a4a5c;letter-spacing:-0.5px;font-family:Georgia,'Times New Roman',serif;}
  .ps{font-size:12px;color:#7a8590;margin-top:3px;letter-spacing:0.3px;text-transform:uppercase;font-weight:500;}
  .dd{font-size:13px;color:#6b7280;text-align:right;line-height:1.6;letter-spacing:0.3px;}

  /* Refined typography */
  body{font-family:-apple-system,'Segoe UI','Helvetica Neue',sans-serif;line-height:1.6;}

  /* Page container with subtle frame */
  .page{border:1px solid #d1d5db;border-radius:2px;background:#fff;position:relative;}
  .page::before{content:'';position:absolute;top:0;left:0;right:0;height:3px;background:linear-gradient(to right,#0a4a5c 0%,#0a4a5c 100%);border-radius:2px 2px 0 0;}

  /* Document title with small caps and decorative rules */
  .doctitle{font-family:Georgia,'Times New Roman',serif;font-size:14px;color:#0a4a5c;font-weight:700;text-align:center;letter-spacing:2px;text-transform:uppercase;margin:28px 0 24px;padding:0 20px;position:relative;}
  .doctitle::before,.doctitle::after{content:'';position:absolute;top:50%;width:40px;height:1px;background:#0a4a5c;}
  .doctitle::before{left:0;}
  .doctitle::after{right:0;}

  /* Document reference number */
  .docref{font-size:10px;color:#9ca3af;letter-spacing:1px;text-align:center;margin:-8px 0 20px;font-family:monospace;}

  /* Refined signature block */
  .sig-line{border-top:1px solid #1a2531;width:200px;margin:28px 0 8px;}
`;
