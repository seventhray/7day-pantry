// Words as receipts shorten them.

/** A receipt token is a word or its abbreviation: the same first letter, its letters in order, and long enough. */
export function abbreviates(token: string, word: string): boolean {
  if (token === word) return true;
  if (word.endsWith("S") && token === word.slice(0, -1)) return true;
  if (token.endsWith("S") && token.slice(0, -1) === word) return true;
  if (token.length < 3 || token[0] !== word[0] || token.length < word.length * 0.4 || token.length > word.length)
    return false;
  // Abbreviations drop vowels ("MLK", "CHKN"). One that keeps a vowel is the word's own beginning up to there: "CARS"
  // is no "crackers".
  const v = token.slice(1).search(/[AEIOUАЕЁИОУЫЭЮЯІЇЄΑΕΗΙΟΥΩ]/) + 1;
  if (v && token.slice(0, v + 1) !== word.slice(0, v + 1)) return false;
  let i = 0;
  for (const c of word) if (c === token[i]) i++;
  return i === token.length;
}
