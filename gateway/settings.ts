// Every setting of the server, read in one place. .env.example explains the ones meant for whoever runs a server; the
// others are for tests. The extras (product search, reading pictures and receipts) are off unless they are set.
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const said = (name: string, otherwise = "") => process.env[name]?.trim() || otherwise;
const names = (name: string) =>
  said(name)
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);
export const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
/** SpacetimeDB's programs: the project's own (setup.ts), or those installed for this user, as on the live server. */
const OWN = path.join(ROOT, ".tools/spacetimedb");
export const TOOLS = fs.existsSync(path.join(OWN, "bin/current"))
  ? OWN
  : path.join(os.homedir(), ".local/share/spacetimedb");
const file = (name: string, otherwise = "") => {
  const f = said(name, otherwise);
  return f && path.resolve(ROOT, f);
};

export const HOST = said("LIST_HOST", "127.0.0.1"),
  PORT = Number(said("LIST_PORT", "4290"));
export const DB = said("LIST_DB", "shopping"),
  STDB = new URL(said("LIST_STDB", "http://127.0.0.1:3030"));
export const DIST = file("LIST_DIST", "web/dist");
/**
 * The database owner's token (the CLI that publishes the module), to read who is in which household. It never leaves
 * the gateway.
 */
export const OWNER_FILE = said("LIST_OWNER_TOKEN_FILE", path.join(TOOLS, "config/cli.toml"));

/** The app's address; others that serve it too; and names that only lead to it. */
export const SITE = said("LIST_SITE").toLowerCase(),
  SITE_ALSO = names("LIST_SITE_ALSO"),
  SITE_REDIRECT = names("LIST_SITE_REDIRECT");
/** The header in which a proxy says who is asking. */
export const IP_HEADER = said("LIST_IP_HEADER").toLowerCase();
/** The Android app's closed test, offered to people on Android: only by the server the app was made for. */
export const ANDROID_TEST = said("LIST_ANDROID_TEST") === "1";
/** The program that sends an alert, given a title and a text (scripts/errors.ts). */
export const NOTIFY = said("LIST_NOTIFY").replace(/^~(?=\/)/, os.homedir());
/** The privacy page of this server, in the place of the general one. */
export const PRIVACY = file("LIST_PRIVACY");
if (PRIVACY && !fs.existsSync(PRIVACY)) throw new Error(`LIST_PRIVACY: there is no file ${PRIVACY}`);

/**
 * The usage page for whoever runs the server (scripts/usage.ts): the first day it counts, where it is, and the folder
 * of its totals. No day, or one that isn't written as 2027-01-31, is no page.
 */
const from = said("LIST_USAGE_FROM");
export const USAGE_FROM = /^\d{4}-\d\d-\d\d$/.test(from) && !Number.isNaN(Date.parse(from)) ? from : "",
  USAGE_HOST = said("LIST_USAGE_HOST", "127.0.0.1"),
  USAGE_PORT = Number(said("LIST_USAGE_PORT", "4295")),
  USAGE_DIR = said("LIST_USAGE_DIR", path.join(os.homedir(), ".local/state/shopping-list/usage"));

/**
 * What the usage page works the costs out from (scripts/usage-cost.ts). 0: not said. The two prices are where its own
 * fields begin.
 */
const rate = (name: string, usual = "0") => Math.max(0, Number(said(name, usual)) || 0);
export const RATES = {
  idle: rate("LIST_WATTS_IDLE"),
  busy: rate("LIST_WATTS_BUSY"),
  ai: rate("LIST_WATTS_AI"),
  price: rate("LIST_POWER_PRICE", "0.30"),
  monthly: rate("LIST_MONTHLY_COSTS"),
  currency: /^[A-Z]{3}$/.test(said("LIST_CURRENCY")) ? said("LIST_CURRENCY") : "USD",
};

/** The extras that run in containers beside this one, under these names (compose.yaml). */
const beside = names("LIST_BESIDE");
export const SEARXNG = said("LIST_SEARXNG", beside.includes("search") ? "http://search:8080/search" : ""),
  LLM = said("LIST_LLM"),
  LLM_MODEL = said("LIST_LLM_MODEL", "qwen3.6-35b-a3b"),
  OCR = said("LIST_OCR", beside.includes("receipts") ? "http://receipts:8897/ocr" : "");
/** What the reader's process, which gets no other setting, needs of them. */
export const FOR_READER = ["LIST_LLM", "LIST_LLM_MODEL", "LIST_OCR", "LIST_BESIDE", "LIST_IMPORT_BASE"];
/** The models a device reads receipts with (scripts/receipt-models.ts). Their names change when they do. */
export const MODELS = file("LIST_MODELS", ".tools/ocr-models");
/** Product numbers from public libraries, in packs (scripts/product-numbers.ts). */
export const PRODUCTS = file("LIST_PRODUCTS", ".tools/products");
/** Where numbers are looked up that those don't have (numbers.ts): "1" for UPCitemdb, or a stand-in's address, for tests. */
const upc = said("LIST_UPCITEMDB");
export const UPCITEMDB = upc === "1" ? "https://api.upcitemdb.com/prod/trial/lookup" : upc;

/** New connections from one address a minute, and pictures from one person an hour. */
export const LIMIT = Number(said("LIST_LIMIT", "60")),
  PICTURES = Number(said("LIST_PICTURES", "15"));
/** For tests: pictures over plain http, and pages from a stand-in. */
export const THUMB_HTTP = said("LIST_THUMB_HTTP") === "1",
  PAGE_BASE = said("LIST_PAGE_BASE"),
  IMPORT_BASE = said("LIST_IMPORT_BASE");
