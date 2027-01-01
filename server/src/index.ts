// The SpacetimeDB module: a household's rules, and the log of locked changes. The parts are in the files beside this one;
// what is named here is what the database and the devices' own copy of the rules (shared/rules.mjs) get.
//
// Every table is private. Phones read through the views (views.ts, sealed-views.ts), which return only their own
// household's rows, and change things only through reducers.
//
// The outbox contract (DESIGN.md): every change carries a change ID and the phone's time of the change (ms since the
// epoch). A change ID already applied does nothing. A change to an item or list that no longer exists does nothing.
// Each field keeps the time it last changed, and an older change to it is ignored. Only real errors throw: not being in
// a household, or bad input. Items and lists are named by IDs made on the phone (uid), so a phone can add an item
// offline and then edit it.

export {
  createHousehold,
  deleteRecovery,
  join,
  joinBy,
  leaveHousehold,
  nameDevice,
  newCode,
  onConnect,
  recover,
  recoverBy,
  removeMember,
  removeMemberNewCode,
  removePerson,
  renameMember,
  seedAccounts,
  setCalendarLink,
  setJoining,
  setOwner,
  setRecovery,
} from "./people.ts";
export {
  addSection,
  addStore,
  linkOption,
  putOffer,
  putOfferFrom,
  removeOffer,
  removeStore,
  renameStore,
  seedDefaults,
  setOfferCode,
  setOfferPack,
  setRegion,
  setSectionIcon,
  setSectionOrder,
  setStoreOrder,
  setStorePrice,
  setStoreSite,
  unlinkOption,
} from "./stores.ts";
export {
  addItem,
  addItemWithUnit,
  addList,
  addListFor,
  checkItem,
  checkItemAt,
  clearChecked,
  deleteItem,
  editItem,
  editItemFields,
  forgetItem,
  linkRecipes,
  moveItem,
  renameKnown,
  renameList,
  restoreItem,
  deleteList,
  shareList,
  setAlso,
  setKnownSection,
  setListStore,
  setPaid,
  setPrice,
  setSection,
  setUnit,
} from "./lists.ts";
export { deleteMeal, deleteRecipe, putMeal, putRecipe, putRecipes } from "./recipes.ts";
export { learnReceipt, noteReceipt } from "./receipts.ts";
export {
  itemHistory,
  myAccount,
  myAlsoCalled,
  myAppliedChanges,
  myCalendarLink,
  myCodeMade,
  myDevices,
  myHousehold,
  myHouseholdState,
  myItemRecipes,
  myItems,
  myKnownItems,
  myLastBought,
  myLists,
  myListShares,
  myMeals,
  myMembers,
  myOfferPacks,
  myOptions,
  myPaid,
  myPeople,
  myPrices,
  myReceiptNames,
  myReceipts,
  myRecipeIndex,
  myRecipes,
  myRegion,
  mySectionIcons,
  mySections,
  myStatus,
  myStorePrices,
  myStoreSites,
  myStores,
  recipeTexts,
} from "./views.ts";
export { commitSnapshot, putPart, putPlan, sealChange, startSealed } from "./sealed.ts";
export {
  checkUnopened,
  deleteHousehold,
  endHousehold,
  keepHousehold,
  ping,
  reportSync,
  sendFeedback,
} from "./upkeep.ts";
export {
  claimAdmin,
  findCode,
  findLink,
  joinLink,
  joinSealed,
  leaveSealed,
  offerInvite,
  recoverSealed,
  rekey,
  replaceLog,
  setInvite,
  setLink,
  setSealedRecovery,
  signOutSealed,
  switchSealed,
} from "./sealed-people.ts";
export {
  myLastDays,
  mySealed,
  mySealedCodes,
  mySealedKey,
  mySealedTail,
  myTakenOut,
  sealedChanges,
  sealedParts,
} from "./sealed-views.ts";
export { beginMove, finishMove, movePart, moveRows, myPhoneKeys, registerKeys } from "./move.ts";
export { init, loadBox, loadDone, loadRows, loadStart } from "./reload.ts";
import { spacetimedb } from "./tables.ts";
export default spacetimedb;
