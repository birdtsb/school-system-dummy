// Thai QR bill-payment payload (EMVCo merchant-presented format, tag 30).
// The layout follows the published Thai QR standard. The biller ID and the
// reference format are dummies until BBL confirms them (spec section 8).

function tlv(id: string, value: string): string {
  return id + String(value.length).padStart(2, '0') + value;
}

/** CRC-16/CCITT-FALSE: polynomial 0x1021, initial value 0xFFFF. */
export function crc16(text: string): string {
  let crc = 0xffff;
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export type BillPaymentQr = {
  billerId: string; // 15 digits
  ref1: string;
  ref2: string;
  amountSatang: number;
};

export function billPaymentPayload(q: BillPaymentQr): string {
  const amount = (q.amountSatang / 100).toFixed(2);
  const merchant =
    tlv('00', 'A000000677010112') + // bill-payment application ID
    tlv('01', q.billerId) +
    tlv('02', q.ref1) +
    tlv('03', q.ref2);
  const body =
    tlv('00', '01') + // payload format
    tlv('01', '12') + // one-time use
    tlv('30', merchant) +
    tlv('53', '764') + // THB
    tlv('54', amount) +
    tlv('58', 'TH') +
    '6304';
  return body + crc16(body);
}

/** Read a payload back into its top-level fields (used by tests). */
export function parseTlv(payload: string): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < payload.length) {
    const id = payload.slice(i, i + 2);
    const len = Number(payload.slice(i + 2, i + 4));
    out[id] = payload.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  return out;
}
