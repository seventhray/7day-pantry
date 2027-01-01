// The device's side of the list, as the screens use it: what they show (useList) and every change they make. The
// parts are in store/.
//
// What the screen shows is the server's rows (or the saved copy, before the connection is up) with the outbox's
// changes applied on top, so a change shows at once, online or not. The outbox sends its changes in order while the
// connection is up, and drops each one when the server answers. Each change has an ID, so sending one twice is
// harmless (DESIGN.md, the outbox contract).
export { type ConnState, type Plight } from "./store/base.ts";
export { wantRecipeText } from "./store/recipe-texts.ts";
export { showMeals } from "./store/connection.ts";
export { currencyAt, region, setRegion } from "./store/region.ts";
export { calendarAddress, setCalendarLink } from "./store/calendar.ts";
export {
  loadNames,
  othersCall,
  shareNames,
  setSharing,
  asksNames,
  setAsksNames,
  type Corrected,
} from "./store/shared-names.ts";
export { sharePrices, type Paid } from "./store/shared-prices.ts";
export { sharing } from "./store/sharing.ts";
export { dropWording, suggestWording } from "./store/wording.ts";
export { phoneReads, readsReceipts } from "./store/scans.ts";
export { together } from "./store/outbox.ts";
export { offerUndo, undoOnList, undoRemove } from "./store/undo.ts";
export {
  addItem,
  addMore,
  addList,
  isLastOpen,
  othersIn,
  shareList,
  checkItem,
  checkItems,
  clearChecked,
  currentListUid,
  deleteItem,
  editItem,
  forgetItem,
  itemHistory,
  linkRecipes,
  moveItems,
  removeItem,
  removeItems,
  renameKnown,
  renameList,
  deleteList,
  setAlso,
  setCurrentList,
  setKnownSection,
  setListStore,
  setPaid,
  setPrice,
  setSection,
  setSections,
  setUnit,
  type Bought,
} from "./store/lists.ts";
export {
  addSection,
  addStore,
  learnReceipt,
  linkOption,
  markNotSold,
  pickStore,
  pickedStore,
  putOffer,
  mergeOffers,
  removeOffer,
  removeStore,
  renameStore,
  setOfferCode,
  setSectionIcon,
  setSectionOrder,
  setStoreOrder,
  setStorePrice,
  setStoreSite,
  splitOffer,
  unlinkOption,
  type PriceSource,
} from "./store/stores.ts";
export {
  anySheet,
  findProducts,
  noteOpened,
  readPage,
  sheetOpened,
  stopAsking,
  type Opened,
} from "./store/products.ts";
export { isPicture, readImport, type Imported, type ImportedRecipe, type Wait } from "./store/imports.ts";
export {
  confirmScan,
  dropScan,
  keepReview,
  readScanAgain,
  retryScan,
  scanReceipt,
  sendScan,
} from "./store/receipts.ts";
export {
  changeRecipes,
  renameInRecipes,
  deleteMeal,
  deleteRecipe,
  forgetApart,
  joinRecipes,
  keepApart,
  keepRecipeDraft,
  keptApart,
  pairOf,
  putMeal,
  moveMeal,
  eatOut,
  putRecipe,
  recipeDraft,
  saveRecipes,
} from "./store/recipes.ts";
export {
  cameByDevice,
  changeCode,
  cleanCode,
  codeFrom,
  codeLost,
  createHousehold,
  deviceCode,
  deviceCodeNow,
  endDeviceCode,
  inviteFrom,
  joinFromLink,
  inviteElsewhere,
  joinHousehold,
  joinLink,
  newRecovery,
  passDeviceCode,
  passWelcome,
  recover,
  saveRecovery,
  byPasskey,
  passkeyFor,
  showCode,
  signInWith,
  takeInvite,
  wholeCode,
  wholeRecovery,
} from "./store/join.ts";
export {
  NO_COPY,
  discardPrevious,
  dropInvite,
  forgetHousehold,
  isGoing,
  leaveForInvite,
  leaveHousehold,
  leftBehind,
  nameBefore,
  putHouseholdBack,
  restorePrevious,
  signOutHere,
} from "./store/leave.ts";
export {
  EMAIL_MAX,
  claimAdmin,
  deleteHousehold,
  deleteRecovery,
  feedbackMax,
  keepHousehold,
  removePerson,
  removePhone,
  renameMe,
  seeArrivals,
  sendFeedback,
  setJoining,
  setOwner,
} from "./store/people.ts";
export { encryptHousehold } from "./store/encrypt.ts";
export {
  backLayer,
  endTrip,
  oneTab,
  settleTabs,
  tellTabs,
  toldTabs,
  seeIncoming,
  setOneTab,
  setTab,
  showRecipe,
  startTrip,
  tab,
  takeWantedRecipe,
  takeWantedSheet,
  wantedRecipe,
  trip,
  type Tab,
  type Trip,
} from "./store/tabs.ts";
export {
  groupBy,
  hintSeen,
  recipeList,
  keepRecipeList,
  noteHint,
  priceMode,
  seeHint,
  setGroupBy,
  setPriceMode,
  setStoreSort,
  storeSort,
} from "./store/prefs.ts";
export { ago, clearNotice, useList } from "./store/view.ts";
export { forWidgets, hasWidgets, startWidgets } from "./store/widgets.ts";
export { openDemo, restore, start, verify } from "./store/start.ts";
export type { Scan, Draft } from "./scans.ts";
export type {
  Also,
  ForRecipe,
  Item,
  List,
  Known,
  Member,
  Household,
  Store,
  Section,
  Option,
  Price,
  StorePrice,
  Recipe,
  Meal,
  Person,
  Region,
} from "./overlay.ts";
export type { Receipt, ReceiptLine } from "../../shared/receipt-ocr.ts";
