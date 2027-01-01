// The product of a pasted link that doesn't tell its name: asked of the server, for the add box and for an item's store.
import { useEffect, useState } from "react";
import { numberInLink, readsPrice } from "../../shared/stores.ts";
import { has } from "./extras.ts";
import * as S from "./store.ts";

const NONE = { url: "", product: "", cents: -1 };

/** Whether the server searches for the product by its number, as its page isn't read. */
export const searched = (link: { url: string; product: string }) =>
  !link.product && !readsPrice(link.url) && has("search") && !!numberInLink(link.url);

/** What a link is for: the name in the link, or the one the server finds, with its price there (-1: unknown). */
export function useLinkProduct(link: { url: string; product: string } | null, storeUid: string) {
  const [found, setFound] = useState(NONE);
  const asks = !!link && !link.product && (readsPrice(link.url) || searched(link)),
    url = asks ? link.url : "";
  useEffect(() => {
    if (!url) return;
    let gone = false;
    // A link typed by hand changes with each letter.
    const wait = setTimeout(
      () =>
        void S.readPage(storeUid, url, true).then(r => {
          const ours = !r.currency || r.currency === S.currencyAt(storeUid);
          if (!gone) setFound({ url, product: r.title, cents: ours && r.title ? r.price : -1 });
        }),
      300,
    );
    return () => {
      gone = true;
      clearTimeout(wait);
    };
  }, [url]);
  const got = url && found.url === url ? found : NONE;
  return {
    product: link?.product || got.product,
    cents: got.cents,
    busy: !!url && found.url !== url,
  };
}
