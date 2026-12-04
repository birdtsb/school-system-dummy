import { describe, expect, it } from 'vitest';
import { billPaymentPayload, crc16, parseTlv } from '../lib/thaiqr';

describe('crc16', () => {
  it('matches the published CRC-16/CCITT-FALSE check value', () => {
    expect(crc16('123456789')).toBe('29B1');
  });
});

describe('bill-payment payload', () => {
  const payload = billPaymentPayload({ billerId: '010550000001100', ref1: '10042', ref2: '27100042', amountSatang: 57_500_00 });

  it('carries the biller ID and both references in tag 30', () => {
    const top = parseTlv(payload);
    const merchant = parseTlv(top['30']);
    expect(merchant['00']).toBe('A000000677010112');
    expect(merchant['01']).toBe('010550000001100');
    expect(merchant['02']).toBe('10042');
    expect(merchant['03']).toBe('27100042');
  });

  it('carries the amount in baht and the THB currency code', () => {
    const top = parseTlv(payload);
    expect(top['54']).toBe('57500.00');
    expect(top['53']).toBe('764');
    expect(top['58']).toBe('TH');
  });

  it('ends with a checksum over everything before it', () => {
    expect(payload.slice(-4)).toBe(crc16(payload.slice(0, -4)));
  });
});
