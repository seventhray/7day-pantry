// Digits of other scripts, which some keyboards type: ٣, ۳ and ३ are all 3.
const ZEROS = [
  0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50, 0xed0, 0xf20, 0x1040, 0x17e0,
  0xff10,
];
export const plainDigits = (s: string) =>
  s.replace(/(?![0-9])\p{Nd}/gu, c => {
    const at = c.codePointAt(0)!,
      zero = ZEROS.find(z => at >= z && at < z + 10);
    return zero ? String(at - zero) : c;
  });
