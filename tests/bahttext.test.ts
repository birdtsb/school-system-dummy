import { describe, expect, it } from 'vitest';
import { bahtText } from '../lib/bahttext';

describe('amount in Thai words', () => {
  it('writes whole baht', () => {
    expect(bahtText(0)).toBe('ศูนย์บาทถ้วน');
    expect(bahtText(1_00)).toBe('หนึ่งบาทถ้วน');
    expect(bahtText(10_00)).toBe('สิบบาทถ้วน');
    expect(bahtText(11_00)).toBe('สิบเอ็ดบาทถ้วน');
    expect(bahtText(21_00)).toBe('ยี่สิบเอ็ดบาทถ้วน');
    expect(bahtText(101_00)).toBe('หนึ่งร้อยเอ็ดบาทถ้วน');
    expect(bahtText(1_000_001_00)).toBe('หนึ่งล้านเอ็ดบาทถ้วน');
    expect(bahtText(1_250_00)).toBe('หนึ่งพันสองร้อยห้าสิบบาทถ้วน');
    expect(bahtText(50_000_00)).toBe('ห้าหมื่นบาทถ้วน');
    expect(bahtText(74_000_00)).toBe('เจ็ดหมื่นสี่พันบาทถ้วน');
  });
  it('writes satang', () => {
    expect(bahtText(1_250_50)).toBe('หนึ่งพันสองร้อยห้าสิบบาทห้าสิบสตางค์');
    expect(bahtText(25)).toBe('ยี่สิบห้าสตางค์');
  });
  it('writes millions', () => {
    expect(bahtText(1_000_000_00)).toBe('หนึ่งล้านบาทถ้วน');
    expect(bahtText(2_500_000_00)).toBe('สองล้านห้าแสนบาทถ้วน');
    expect(bahtText(10_592_260_00)).toBe('สิบล้านห้าแสนเก้าหมื่นสองพันสองร้อยหกสิบบาทถ้วน');
  });
});
