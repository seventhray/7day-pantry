/**
 * What a text says, for comparing: capitals, marks and spacing do not matter, numbers do (with every mark
 * taken out, 1.5 g was 15 g and 1/2 cup was 12 cup, and a merge called them the same).
 */
export function saying(s: string): string {
  // "2½" is "2 1/2", never "21/2".
  const t = s
    .replace(/[\u00bc-\u00be\u2150-\u215e\u2189]/g, c => ` ${c.normalize("NFKC")} `)
    .normalize("NFKC")
    .replace(/\u2044/g, "/")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .toLowerCase();
  // ".5" is 0.5, not 5, and "-18 C" is not 18 C. A minus counts before a temperature
  // alone: "2 -3" is a range, and "-2 onions" is how some apps write a list.
  return (
    t
      .replace(/(^|[^\d\p{L}.,])[.,](?=\d)/gmu, "$10.")
      .match(
        /(?<=^|[\s(])-\d+(?:[.,]\d+)?(?=\s*(?:[°º]|degrees?\b|[cf](?=\s*(?:$|[.,;:)]|(?:or|for|until|and)\b))))|\d+(?:(?:[.,:]|[ \t]*[/-][ \t]*)\d+)*|[\p{L}\p{M}]+/gmu,
      ) ?? []
  )
    .map(w =>
      w
        .replace(/\s+/g, "")
        .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
        .replace(/(\d),(?=\d)/g, "$1.")
        .replace(/(\.\d*?)0+(?!\d)/g, "$1")
        .replace(/\.(?!\d)/g, ""),
    )
    .join(" ");
}
