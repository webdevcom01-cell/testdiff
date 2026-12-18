export type Pairing<B, H> = {
  /** One slot per base item, in base order. */
  readonly slots: readonly { readonly base: B; readonly head: H | undefined }[];
  /** Head items no base item took, in head order. */
  readonly unpairedHead: readonly H[];
};

/**
 * Pairs each base item with the first still-unpaired head item it matches, both in source order.
 * The passes run one after another, so a pair made by an earlier pass is never reconsidered.
 */
export function pairInPasses<B, H extends object>(
  base: readonly B[],
  head: readonly H[],
  passes: readonly ((base: B, head: H) => boolean)[],
): Pairing<B, H> {
  const unpairedHead = [...head];
  const headOf = new Map<number, H>();
  for (const matches of passes) {
    for (const [index, item] of base.entries()) {
      if (headOf.has(index)) {
        continue;
      }
      const found = unpairedHead.find((candidate) => matches(item, candidate));
      if (found !== undefined) {
        headOf.set(index, found);
        unpairedHead.splice(unpairedHead.indexOf(found), 1);
      }
    }
  }
  return {
    slots: base.map((item, index) => ({ base: item, head: headOf.get(index) })),
    unpairedHead,
  };
}

/** Element by element, so a separator inside an element cannot make two different lists equal. */
export function sameList<T extends {}>(
  a: readonly T[],
  b: readonly T[],
  isSame: (a: T, b: T) => boolean,
): boolean {
  return (
    a.length === b.length &&
    a.every((item, index) => {
      const other = b[index];
      return other !== undefined && isSame(item, other);
    })
  );
}
