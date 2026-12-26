// The More menu, and its smaller pages: help, feedback, about, view.
import { useState } from "react";
import { offersBeta, BETA_GROUP, BETA_JOIN } from "../beta.ts";
import { has } from "../extras.ts";
import * as S from "../store.ts";
import { loadTheme } from "../theme.ts";
import { BRIGHT } from "./Appearance.tsx";
import type { SheetName } from "./BottomBar.tsx";
import { DuplicatesSheet } from "./Duplicates.tsx";
import { Choice } from "./fields.tsx";
import {
  GearIcon,
  StoreIcon,
  ImportIcon,
  PeopleIcon,
  PhoneIcon,
  HelpIcon,
  MessageIcon,
  InfoIcon,
  OpenIcon,
  BookIcon,
  ListIcon,
  CopiesIcon,
} from "./icons.tsx";
import { ImportSheet } from "./Import.tsx";
import { Sheet } from "./Sheet.tsx";
import { Logo } from "./Wordmark.tsx";

// ---- the menu and its sheets

export function MenuSheet({ onPick, onClose }: { onPick: (s: SheetName) => void; onClose: () => void }) {
  const t = loadTheme();
  const entries: [SheetName, string, string, React.ReactNode][] = [
    ["settings", "Settings", "Lists, tabs, screen, currency, units", <GearIcon />],
    ["lists", "Stores", "Add or reorder stores, set aisle order", <StoreIcon />],
    ["import", "Import and Sort", "Recipes, shopping lists, duplicates", <ImportIcon />],
    ["household", "Household", "Members, devices, recovery", <PeopleIcon />],
    [
      "phone",
      "Appearance",
      [BRIGHT[t.mode], `Text ${t.text}%`, t.rows === "compact" ? "Compact items" : "Spacious items"].join(" · "),
      <PhoneIcon />,
    ],
    ["help", "Help", "", <HelpIcon />],
    ["feedback", "Send feedback", "Issues and suggestions", <MessageIcon />],
    ["about", "About", "Version and privacy", <InfoIcon />],
  ];
  return (
    <Sheet title="Menu" logo onClose={onClose}>
      <ul className="plainlist menu">
        {entries.map(([to, label, sub, icon]) => (
          <li key={to}>
            <button className="menu-item" onClick={() => onPick(to)}>
              <span className="menu-icon">{icon}</span>
              <span>
                <b>{label}</b>
                {sub && <span className="muted">{sub}</span>}
              </span>
            </button>
          </li>
        ))}
        {offersBeta && (
          <li>
            <a className="menu-item" href={BETA_GROUP} target="_blank" rel="noreferrer">
              <span className="menu-icon">
                <OpenIcon />
              </span>
              <span>
                <b>Android beta</b>
                <span className="muted">1. Join the group for testers</span>
              </span>
            </a>
          </li>
        )}
        {offersBeta && (
          <li>
            <a className="menu-item" href={BETA_JOIN} target="_blank" rel="noreferrer">
              <span className="menu-icon">
                <OpenIcon />
              </span>
              <span>
                <b>Get the Android app</b>
                <span className="muted">2. Once you're in the group</span>
              </span>
            </a>
          </li>
        )}
      </ul>
    </Sheet>
  );
}

/**
 * More, Import and Sort: recipes and shopping lists come in by a button each, and duplicates are found. Recipes' own
 * Import starts at the recipes.
 */
export function ImportAndSort({
  start,
  listUid,
  onClose,
  onRecipes,
}: {
  start: "" | "recipes";
  listUid: string;
  onClose: () => void;
  onRecipes: () => void;
}) {
  const [part, setPart] = useState<"" | "recipes" | "list" | "twins">(start),
    onBack = start ? undefined : () => setPart("");
  if (part === "twins") return <DuplicatesSheet onBack={onBack} onClose={onClose} />;
  if (part)
    return <ImportSheet kind={part} listUid={listUid} onBack={onBack} onClose={onClose} onRecipes={onRecipes} />;
  return (
    <Sheet title="Import and Sort" onClose={onClose}>
      <ul className="plainlist menu">
        {(
          [
            [
              "recipes",
              "Import recipes",
              has("pictures") ? "From a link, text, a file or a photo" : "From a link, text or a file",
              <BookIcon />,
            ],
            [
              "list",
              "Import shopping lists",
              has("pictures") ? "From text, a file or a photo" : "From text or a file",
              <ListIcon />,
            ],
            ["twins", "Find duplicates", "Items or recipes saved twice", <CopiesIcon />],
          ] as const
        ).map(([to, label, sub, icon]) => (
          <li key={to}>
            <button className="menu-item" onClick={() => setPart(to)}>
              <span className="menu-icon">{icon}</span>
              <span>
                <b>{label}</b>
                <span className="muted">{sub}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/** How the list is shown on this phone: grouping, price comparison and store order. */
export function ViewSheet({
  anyOffers,
  allStores,
  onClose,
}: {
  anyOffers: boolean;
  allStores: boolean;
  onClose: () => void;
}) {
  S.useList();
  return (
    <Sheet title="View" onClose={onClose}>
      <Choice
        label="Group items"
        value={S.groupBy()}
        options={[
          ["section", "By section"],
          ["store", "By store"],
        ]}
        onChange={S.setGroupBy}
        note={
          allStores
            ? "Group by store to see each item under the store where you buy it."
            : "Pick All stores to group items by store."
        }
      />
      {anyOffers && (
        <Choice
          label="Compare prices"
          value={S.priceMode()}
          options={[
            ["lowest", "Lowest price"],
            ["value", "Best value"],
          ]}
          onChange={S.setPriceMode}
          note="Best value compares price per ounce or item."
        />
      )}
      <Choice
        label="Store order"
        value={S.storeSort()}
        options={[
          ["ours", "Household order"],
          ["used", "Most used first"],
        ]}
        onChange={S.setStoreSort}
        note="These settings apply to this device only."
      />
    </Sheet>
  );
}

export function HelpSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Help" onClose={onClose}>
      <div className="help">
        <h3>Plan</h3>
        <ul>
          <li>
            Type an item and press Enter. A number or amount at the start sets the quantity. Words in brackets become a
            note.
          </li>
          <li>Items already on the list aren't added twice. A new amount in the same unit is added to the item.</li>
          <li>Tap an item to edit or delete it. Swipe left to remove it from the list.</li>
          <li>Pick a store at the top to see its items in aisle order. Items for other stores turn gray.</li>
          <li>Use Not sold at, on an item's page, to hide the item at those stores.</li>
          <li>
            Use Buy at, on an item's page, to set its stores, prices and package sizes. Find sends the item's name to
            search engines, without your name or IP address.
          </li>
          <li>To pick several items, tap Select, or press and hold an item.</li>
          <li>Use Merge to make two items one. It's in Select, and on each item's page.</li>
          <li>History shows past items, with dates and prices paid.</li>
        </ul>
        <h3>Shop</h3>
        <ul>
          <li>Tap an item or swipe it right when it's in the cart. Tap it again to put it back.</li>
          <li>
            The bar above the tabs shows the cart's total and about what is left. Items without a price are counted
            separately.
          </li>
          <li>
            A trip starts when you check off the first item. Tap Done shopping to see if the list is current and what's
            left. End trip moves the cart to Recently bought.
          </li>
          <li>Use Scan receipt to mark items bought, with the prices paid.</li>
        </ul>
        <h3>Recipes and Meals</h3>
        <ul>
          <li>Tap an ingredient or a step to cross it off. Servings scales the amounts.</li>
          <li>
            A recipe's cost is for the amounts it uses, at the lowest prices you have. "At least" means some ingredients
            have no price yet.
          </li>
          <li>Tap a time in the directions to start a timer. It rings only while the app is open on the screen.</li>
          <li>Add to list shows the ingredients first. Check the ones to buy. Those already on the list are marked.</li>
          <li>Add to meal plan opens Meals. Tap a day to add the recipe to it.</li>
          <li>When you rename an item from a recipe, the app asks if you want to update the recipe too.</li>
          <li>Swipe left or right in Meals to see other days.</li>
          <li>In Meals, tap Add to shopping list to add the planned recipes' ingredients to a list.</li>
          <li>Tap the dates in Meals to pick a day from a month.</li>
          <li>In Meals, tap Calendar link to see the plan in a calendar app.</li>
          <li>Use Export to save recipes as a file.</li>
          <li>Open More, then Import and Sort, to import recipes and lists or find duplicates.</li>
        </ul>
        {S.hasWidgets() && (
          <>
            <h3>Widgets</h3>
            <ul>
              <li>Touch and hold the home screen, tap Widgets and find 7day Pantry. Pick Shop, Meals or Cook.</li>
              <li>Tap items, ingredients or steps in a widget to check them off.</li>
              <li>Touch and hold a widget to resize it.</li>
            </ul>
          </>
        )}
        <h3>Syncing</h3>
        <ul>
          <li>
            <span className="dot ok" /> Green: saved. <span className="dot busy" /> Blue: connecting or saving.{" "}
            <span className="dot off" /> Gray: offline.
          </li>
          <li>Lists work offline. Changes sync when you're back online.</li>
        </ul>
        <h3>Devices and members</h3>
        <ul>
          <li>To add a device, open More, then Household, and tap Add a device.</li>
          <li>To invite a member, open More, then Household, and tap Create invite code.</li>
        </ul>
      </div>
    </Sheet>
  );
}

export function FeedbackSheet({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState(""),
    [email, setEmail] = useState(""),
    [state, setState] = useState<"" | "sending" | "sent">(""),
    [error, setError] = useState("");
  const send = async () => {
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
      return setError("Enter a valid email address.");
    setState("sending");
    const e = await S.sendFeedback(text.trim(), email.trim());
    setError(e);
    setState(e ? "" : "sent");
  };
  if (state === "sent")
    return (
      <Sheet title="Send feedback" onClose={onClose}>
        <p role="status">Feedback sent. Thank you.</p>
      </Sheet>
    );
  return (
    <Sheet title="Send feedback" onClose={onClose}>
      <label>
        Report a problem or suggest an improvement
        <textarea
          value={text}
          onChange={e => setText(e.target.value)}
          rows={6}
          maxLength={S.feedbackMax()}
          placeholder="What you did, what you expected, and what happened"
        />
      </label>
      <label>
        Email address (optional, for replies)
        <input
          type="email"
          value={email}
          onChange={e => setEmail(e.target.value)}
          maxLength={S.EMAIL_MAX}
          autoComplete="email"
          autoCapitalize="none"
        />
      </label>
      <p className="muted small-note">
        Your first name, the app version, your device type, and your household's and account's ID numbers will be shared
        with the developer unencrypted. No list data is sent.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="primary" disabled={!text.trim() || state === "sending"} onClick={() => void send()}>
        {state === "sending" ? "Sending…" : "Send"}
      </button>
    </Sheet>
  );
}

export function AboutSheet({ onClose }: { onClose: () => void }) {
  const { sealed } = S.useList();
  return (
    <Sheet title="About" onClose={onClose}>
      <div className="wordmark">
        <Logo />
      </div>
      <p className="muted">
        Version {__APP_VERSION__} ({__APP_COMMIT__}), updated{" "}
        {new Date(__APP_BUILT__ + "T12:00:00").toLocaleDateString(undefined, {
          year: "numeric",
          month: "long",
          day: "numeric",
        })}
        .
      </p>
      {sealed ? (
        <>
          <p>
            Your household is end-to-end encrypted. Only its members' devices can read its lists, recipes, meals and
            prices. There are no ads and no tracking.
          </p>
          <p className="muted">
            Some features send the server unencrypted content, such as a product search or a photo you choose to send.
            The privacy policy lists them, and what information the application can access about your household.
          </p>
        </>
      ) : (
        <>
          <p>
            This household isn't encrypted, so the server can read its lists. No ads and no tracking. Error reports are
            only sent if you allow them in Settings.
          </p>
          <p className="muted">
            Product searches go through our server. Receipt photos are read on the server and not kept there.
          </p>
        </>
      )}
      <p className="muted">Built with SpacetimeDB by Clockwork Labs. Fonts: Inter and EB Garamond.</p>
      <p className="about-links">
        <a href="/privacy">Privacy policy</a> <a href="/licenses">Licenses</a>{" "}
        {__APP_SOURCE__ && (
          <a href={__APP_SOURCE__} target="_blank" rel="noreferrer">
            Source code
          </a>
        )}
      </p>
    </Sheet>
  );
}
