
/**
 * A copy of api.recta.build's own name reader (route-hint src/api/network-names.ts), so this package reads names exactly as
 * the service does before it signs a request.
 *
 * BIT-OPS-207 (Miguel, 2026-12-05: «si alguien pone Ethereum Mainnet, Recta debería saber que está hablando de
 * Ethereum»). On 2026-12-04 a real @recta/mcp user got three 400s from the fit check because it wrote network names the
 * way people write them («Ethereum Mainnet», «bsc») and not as Recta's keys. A name is not a secret and carries no
 * economic meaning, so every unsigned public entry reads any reasonable name for a network or an asset as the key it
 * means: case, spaces and punctuation are ignored, common names and exchange labels (ETH, mainnet, BSC, BEP20, Arbitrum
 * One, OP Mainnet…), chain IDs (decimal or hex, as text or number) and CAIP-2 ids (eip155:8453) are recognised. A
 * name that still means nothing is refused with the valid keys and the closest one. Only unambiguous names are mapped:
 * a name that could mean two networks or two tokens (USDC.e, «L2») is never guessed.
 *
 * The signed evaluation is signed byte for byte, so it keeps taking only the keys; the answers that lead to it (the
 * preflight's `body_to_sign`, the template) already carry them.
 */

/** Every network key Recta serves (as of BIT-OPS-207, 2026-12-05), sorted. Kept equal to api.recta.build's lists. */
export const RECTA_NETWORK_KEYS: readonly string[] = Object.freeze(["arbitrum", "arc", "avalanche", "base", "bitcoin_l1", "bnb_chain", "ethereum", "hyperevm", "ink", "linea", "monad", "optimism", "polygon", "robinhood_chain", "solana_mainnet", "tron_mainnet", "unichain"]);
/** A network key, for editors that offer it as a choice; any other name is still read (`networkKeyOf`). */
export type RectaNetwork = "arbitrum" | "arc" | "avalanche" | "base" | "bitcoin_l1" | "bnb_chain" | "ethereum" | "hyperevm" | "ink" | "linea" | "monad" | "optimism" | "polygon" | "robinhood_chain" | "solana_mainnet" | "tron_mainnet" | "unichain";
/** An asset key. */
export type RectaAsset = "BTC" | "ETH" | "USDC" | "USDC_BINANCE_PEG" | "USDG" | "USDT" | "USDT_BINANCE_PEG" | "USDT_OP_BRIDGED";
/** A route key. */
export type RectaProvider = "across" | "cctp_v2_fast" | "cctp_v2_standard" | "chainflip" | "debridge_dln" | "lifi" | "relay" | "stargate_v2" | "thorchain" | "usdg_oft" | "usdt0";
/** Every asset key Recta serves, sorted. */
export const RECTA_ASSET_KEYS: readonly string[] = Object.freeze(["BTC", "ETH", "USDC", "USDC_BINANCE_PEG", "USDG", "USDT", "USDT_BINANCE_PEG", "USDT_OP_BRIDGED"]);

/** Lowercase letters and digits only: «Ethereum Mainnet», «ethereum-mainnet» and «ETHEREUM_MAINNET» are one name. */
const compact = (s: string): string => plain(s).replace(/[^a-z0-9]/g, "");
/** Lowercase without accents («Etheréum» is «ethereum»). */
const plain = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
/** Fable #391 F-1 / re-audit B3: after accents are dropped, a name must be printable ASCII (no «ⓔthereum», full-width
 *  digits, zero-width or control characters). */
const readable = (s: string): boolean => /^[\x20-\x7e]*$/.test(plain(s));
/** Longest text read as a name; anything longer is left as sent. */
const MAX_NAME = 64;

/**
 * How a value is read. EXACT (every path, the signing ones included): case, spaces, signs and accents; the listed names;
 * filler words (mainnet, network…); a chain ID or CAIP-2 id; the network's own key for a plain token. NEAR (only the
 * unsigned answers that list what they read): also one slip in a long name («solanu», «Etherium», «polgyon»), and amounts
 * written with separators or a unit. Fable on BIT-OPS-207: a guess must never reach a request that is signed.
 */
export interface ReadOptions { readonly near?: boolean }

/** EVM chain IDs of the served networks. */
const EVM_CHAIN_IDS: Readonly<Record<string, number>> = Object.freeze({
  ethereum: 1, optimism: 10, bnb_chain: 56, unichain: 130, polygon: 137, monad: 143, hyperevm: 999, robinhood_chain: 4663,
  arc: 5042, base: 8453, arbitrum: 42161, avalanche: 43114, ink: 57073, linea: 59144,
});
/** Tron's chain ID (0x2b6653dc), as wallets and CAIP-2 (`tron:0x2b6653dc`) give it. */
const TRON_CHAIN_ID = 728126428;
/** CAIP-2 ids of the non-EVM networks (lowercase, exact). */
const NON_EVM_CAIP2: Readonly<Record<string, string>> = Object.freeze({
  "solana:5eykt4usfv8p8njdtrepy1vzqkqzkvdp": "solana_mainnet",
  "tron:0x2b6653dc": "tron_mainnet",
  "tron:728126428": "tron_mainnet",
  "bip122:000000000019d6689c085ae165831e93": "bitcoin_l1",
});

/** Names people and models use for each network (compacted), beyond the key itself. Only unambiguous ones. */
const NETWORK_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  ethereum: ["eth", "ether", "mainnet", "ethmainnet", "ethereummainnet", "homestead", "erc20"],
  arbitrum: ["arb", "arb1", "arbitrumone", "arbone"],
  base: ["basemainnet"],
  optimism: ["op", "opmainnet", "optimismmainnet"],
  polygon: ["matic", "pol", "polygonpos", "polygonmainnet", "maticmainnet"],
  avalanche: ["avax", "avalanchec", "avalanchecchain", "avaxc", "avaxcchain", "cchain"],
  bnb_chain: ["bsc", "bnb", "bnbchain", "bnbsmartchain", "binancesmartchain", "bep20", "bscmainnet", "binance", "bnbsmart", "binancesmart"],
  linea: ["lineamainnet"],
  unichain: ["unichainmainnet"],
  ink: ["inkmainnet"],
  hyperevm: ["hyperliquidevm"],
  monad: ["monadmainnet"],
  arc: ["arcmainnet"],
  robinhood_chain: ["robinhood", "robinhoodchain"],
  solana_mainnet: ["solana", "sol", "solanamainnetbeta", "mainnetbeta"],
  tron_mainnet: ["tron", "trx", "trc20"],
  bitcoin_l1: ["bitcoin", "btc", "bitcoinmainnet"],
});
/** The long names a slip is measured against (no short alias: «op», «bsc», «base» are one slip from other chains). */
const NETWORK_NEAR_NAMES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  ethereum: ["ethereum"], arbitrum: ["arbitrum"], optimism: ["optimism"], polygon: ["polygon"], avalanche: ["avalanche"],
  bnb_chain: ["binancesmart", "bnbsmart"], unichain: ["unichain"], hyperevm: ["hyperliquid", "hyperevm"], robinhood_chain: ["robinhood"],
  solana_mainnet: ["solana"], bitcoin_l1: ["bitcoin"], linea: ["linea"], monad: ["monad"],
});
const NETWORK_BY_NAME: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  for (const key of RECTA_NETWORK_KEYS) {
    m.set(compact(key), key);
    for (const alias of NETWORK_ALIASES[key] ?? []) m.set(alias, key);
  }
  return m;
})();
const NETWORK_NEAR: ReadonlyMap<string, string> = new Map(Object.entries(NETWORK_NEAR_NAMES).filter(([k]) => RECTA_NETWORK_KEYS.includes(k)).flatMap(([k, names]) => names.map((n) => [n, k] as const)));
const CHAIN_ID_TO_NETWORK: ReadonlyMap<bigint, string> = new Map([
  ...Object.entries(EVM_CHAIN_IDS).filter(([k]) => RECTA_NETWORK_KEYS.includes(k)).map(([k, id]) => [BigInt(id), k] as const),
  ...(RECTA_NETWORK_KEYS.includes("tron_mainnet") ? [[BigInt(TRON_CHAIN_ID), "tron_mainnet"] as const] : []),
]);

/**
 * Another chain, a test network or a word that changes which chain is meant: never read as a served network, even inside
 * brackets («Ethereum (Sepolia)», «opBNB Chain», «Arbitrum Nova», «Bitcoin SV», «Polygon zkEVM», «Linera»).
 */
const OTHER_CHAIN_WORDS = /(test|devnet|sepolia|goerli|holesky|hoodi|amoy|mumbai|fuji|chapel|shasta|nile|signet|regtest|nova|zk|cardona|bartio|opbnb|bob|blast|mint|sei|okx|linera|litecoin|bitcoinsv|bsv|cash|classic|gold|ethw|ethpow|xchain|pchain|subnet|sidechain|beacon|bridged|wrapped|staging|local|fork|old|legacy|v1)/;
/** Filler words, read only whole («Ethereum Mainnet», «Linea network», «the BNB chain»). */
const FILLER_WORDS: ReadonlySet<string> = new Set(["mainnet", "network", "blockchain", "chain", "main", "net", "the", "l1", "evm", "one", "l2", "layer2", "rollup", "id", "chainid"]);
/** Fable re-audit A3/A4: filler words that name a kind of chain fit only those chains («Hyperliquid L1» is HyperCore,
 *  «Avalanche L1» a subnet, «Ethereum L2» none). */
const FILLER_ONLY_FOR: Readonly<Record<string, readonly string[]>> = Object.freeze({
  l1: ["ethereum", "bitcoin_l1"],
  one: ["arbitrum"],
  l2: L2_NETWORKS(), layer2: L2_NETWORKS(), rollup: L2_NETWORKS(),
  // Fable N2: «Solana EVM» is Neon, not Solana.
  evm: Object.keys(EVM_CHAIN_IDS),
});
function L2_NETWORKS(): readonly string[] { return ["arbitrum", "base", "optimism", "linea", "unichain", "ink"]; }
/** Gas paid in ETH: «Base (ETH)», «Arbitrum One (ETH)» as exchanges label them. */
const ETH_GAS_NETWORKS: ReadonlySet<string> = new Set(["ethereum", ...L2_NETWORKS()]);
/** Names read only in the free checks that list what they read: they may mean a neighbour Recta does not serve
 *  («Hyperliquid» alone can be HyperCore). */
const NETWORK_NEAR_ONLY: ReadonlyMap<string, string> = new Map([["hyperliquid", "hyperevm"]]);
/** Another chain one slip from a served name: never read from a slip. */
const OTHER_CHAIN_SLIPS: ReadonlySet<string> = new Set(["litcoin", "lightcoin", "inichain", "gonad", "nomad", "linear", "alinea", "arbitrumnova", "bitcoins"]);

/** The network a written chain ID names: decimal, 0x hex or eip155:<id> only (never «1.0» or «Base (84532)»). */
function networkOfChainId(text: string): string | undefined {
  const m = /^(?:eip155[:_-])?(0x[0-9a-f]{1,16}|[0-9]{1,20})$/i.exec(text);
  return m === null ? undefined : CHAIN_ID_TO_NETWORK.get(BigInt(m[1]!));
}

/** The network key a name means, or undefined. With `near`, a slip in a long name pointing to one network alone is read. */
export function networkKeyOf(raw: unknown, options: ReadOptions = {}): string | undefined {
  if (typeof raw === "number") return Number.isSafeInteger(raw) && raw > 0 ? CHAIN_ID_TO_NETWORK.get(BigInt(raw)) : undefined;
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_NAME || !readable(raw)) return undefined;
  const text = plain(raw.trim());
  const byId = networkOfChainId(text);
  if (byId !== undefined) return byId;
  const caip = NON_EVM_CAIP2[text];
  if (caip !== undefined) return RECTA_NETWORK_KEYS.includes(caip) ? caip : undefined;
  if (OTHER_CHAIN_WORDS.test(compact(text))) return undefined;
  // «Base (8453)»: a chain ID in brackets must be the same network; any other bracket word is read with the name.
  const bracket = /^(.*?)[([](.*?)[)\]]\s*$/.exec(text);
  let name = text;
  if (bracket !== null) {
    const inner = bracket[2]!.trim();
    const innerId = /^[0-9a-fx:]+$/i.test(inner) ? networkOfChainId(inner) : undefined;
    const outer = networkKeyOf(bracket[1]!, options);
    if (/^[0-9a-fx:]+$/i.test(inner)) return innerId !== undefined && innerId === outer ? outer : undefined;
    // «Ethereum (ERC20)», «Tron (TRC20)», «Polygon (MATIC)», «Base (L2)», «Base (ETH)»: the bracket names the same
    // network, its kind or its gas token; anything else is read with the name.
    if (outer !== undefined) {
      const innerKey = networkKeyOf(inner);
      const kind = compact(inner);
      // Fable N1: the gas rule only for the token's own name («Base (Ethereum)», «ARB (ERC20)», «Base (eip155:1)» are not it).
      if (innerKey === outer || (["eth", "ether"].includes(kind) && ETH_GAS_NETWORKS.has(outer)) || (FILLER_ONLY_FOR[kind] ?? []).includes(outer)) return outer;
    }
    name = `${bracket[1]} ${inner}`;
  }
  // «Base Layer 2», «layer-1».
  name = name.replace(/\blayer[\s_-]*([12])\b/g, "l$1");
  const words = name.split(/[^a-z0-9]+/).filter((w) => w.length > 0);
  const kept = words.filter((w) => !FILLER_WORDS.has(w));
  const fits = (key: string): boolean => words.every((w) => FILLER_ONLY_FOR[w] === undefined || FILLER_ONLY_FOR[w]!.includes(key));
  // «chain 8453», «chain id 8453».
  if (kept.length === 1 && /^[0-9]+$/.test(kept[0]!)) {
    // Fable N3: only filler words around the ID («chain 8453», «chain id 8453»), nothing else.
    const id = networkOfChainId(kept[0]!);
    return id !== undefined && /^[a-z0-9 ]+$/.test(name.trim()) && words.every((w) => w === kept[0] || ["chain", "id", "chainid"].includes(w)) ? id : undefined;
  }
  const forms = [...new Set([compact(name), kept.join("")])].filter((f) => f.length > 0);
  for (const form of forms) {
    const hit = NETWORK_BY_NAME.get(form) ?? (options.near === true ? NETWORK_NEAR_ONLY.get(form) : undefined);
    if (hit !== undefined) return form === compact(name) && NETWORK_BY_NAME.get(form) !== undefined ? hit : fits(hit) ? hit : undefined;
  }
  if (options.near !== true) return undefined;
  // A slip in a long filler word too («mainet», «netwrok»).
  const form = kept.filter((w) => !(w.length >= 6 && ["mainnet", "network", "blockchain"].some((f) => distance(w, f) <= 1))).join("");
  if (form.length < 5 || /[0-9]/.test(form) || OTHER_CHAIN_SLIPS.has(form)) return undefined;
  const near = nearestOf(form, NETWORK_NEAR);
  return near !== undefined && near.unique && near.d <= (form.length >= 10 ? 2 : 1) && plausibleSlip(form, near.name) && fits(near.key) ? near.key : undefined;
}

/** Names for each asset (compacted) beyond the key itself. Only exact names: tickers are never read from a slip. */
const ASSET_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  USDC: ["usdcoin", "circleusdc", "nativeusdc", "usdollarcoin", "usdcnative"],
  USDT: ["tether", "tetherusd", "tetherusdt", "usdt0", "usdtzero"],
  ETH: ["ether", "ethereum", "nativeeth"],
  BTC: ["bitcoin", "xbt"],
  USDG: ["globaldollar", "paxosglobaldollar"],
});
/** Long asset names a slip is measured against («tehter», «usd coinn»). */
const ASSET_NEAR: ReadonlyMap<string, string> = new Map([["usdcoin", "USDC"], ["tether", "USDT"], ["tetherusd", "USDT"], ["globaldollar", "USDG"]]);
/** Words that make it another token («bridged», «wrapped», «eur», «.e»). */
const OTHER_TOKEN_WORDS = /(bridged|wrapped|eur|aud|gbp|jpy|staked|liquid|yield|savings|synthetic|^w|^a(?=usd)|^c(?=usd)|^s(?=usd|eth|btc)|^m(?=eth)|^o(?=eth)|^r(?=eth|btc)|^st|^cb|^we|e$|b$)/;
const ASSET_BY_NAME: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  for (const key of RECTA_ASSET_KEYS) {
    m.set(compact(key), key);
    for (const alias of ASSET_ALIASES[key] ?? []) m.set(alias, key);
  }
  return m;
})();
/** On BNB Chain the only USDC and USDT are Binance-Peg: the plain names mean those keys there. */
const PLAIN_ON_NETWORK: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  bnb_chain: { usdc: "USDC_BINANCE_PEG", usdcoin: "USDC_BINANCE_PEG", usdt: "USDT_BINANCE_PEG", tether: "USDT_BINANCE_PEG", tetherusd: "USDT_BINANCE_PEG" },
});

/**
 * The asset key a name means, or undefined. With the side's network, a plain USDC or USDT on BNB Chain is its
 * Binance-Peg key. USDT on Optimism is never guessed (USDT0 there is not the served USDT_OP_BRIDGED). With `near`, one
 * slip in a long name («tehter») that is not another token's own name.
 */
export function assetKeyOf(raw: unknown, network?: string, options: ReadOptions = {}): string | undefined {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_NAME || !readable(raw.replace(/₮/g, "t"))) return undefined;
  // «USD₮0», as Tether's own contracts name USDT0.
  const name = compact(raw.trim().replace(/₮/g, "t"));
  const onNetwork = network === undefined ? undefined : PLAIN_ON_NETWORK[network]?.[name];
  if (onNetwork !== undefined) return onNetwork;
  const key = ASSET_BY_NAME.get(name);
  if (key !== undefined) return pegOn(key, network);
  if (options.near !== true || name.length < 6 || /[0-9]/.test(name) || OTHER_TOKEN_WORDS.test(name)) return undefined;
  const near = nearestOf(name, ASSET_NEAR);
  if (near === undefined || !near.unique || near.d > 1 || !plausibleSlip(name, near.name)) return undefined;
  // Fable re-audit A1: a name holding another ticker («usdt coin», «usde coin», «tether usds») is that token.
  const ticker = /usd[a-z]/.exec(name.replace(/usdollar/g, ""))?.[0];
  if (ticker !== undefined && ticker !== ({ USDC: "usdc", USDT: "usdt" } as Readonly<Record<string, string>>)[near.key]) return undefined;
  return pegOn(near.key, network);
}

/** On BNB Chain the only USDC and USDT are Binance-Peg: any name of them means that key there (re-audit B7). */
function pegOn(key: string, network: string | undefined): string {
  return (network === undefined ? undefined : PLAIN_ON_NETWORK[network]?.[key.toLowerCase()]) ?? key;
}

/** Edit distance with a swap of two neighbouring letters counted as one slip («polgyon»); names are short. */
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[a.length]![b.length]!;
}

/** The key whose name is nearest to `name`, its distance, and whether no other key is as near. */
function nearestOf(name: string, names: ReadonlyMap<string, string>): { readonly key: string; readonly name: string; readonly d: number; readonly unique: boolean } | undefined {
  if (name.length > 40) return undefined;
  let best: { key: string; name: string; d: number; unique: boolean } | undefined;
  for (const [alias, key] of names) {
    const d = distance(name, alias);
    if (best === undefined || d < best.d) best = { key, name: alias, d, unique: true };
    else if (d === best.d && key !== best.key) best.unique = false;
  }
  return best;
}

/**
 * Fable re-audit A1/A2: a slip people make, not another name. The first letter must be the same («gonad», «aether»,
 * «ebridge» are other names), and the whole name plus one more letter is another name («bitcoinz», «linear»,
 * «ethereumx») unless the letter is doubled («bitcoinn»).
 */
function plausibleSlip(written: string, target: string): boolean {
  if (written[0] !== target[0]) return false;
  if (written.length === target.length + 1 && written.startsWith(target)) return written.at(-1) === target.at(-1);
  return true;
}

/** The network key to suggest for an unreadable name (never one that names another chain). */
export function closestNetworkOf(raw: unknown): string | undefined {
  const known = networkKeyOf(raw, { near: true });
  if (known !== undefined || typeof raw !== "string" || raw.length > MAX_NAME || !readable(raw) || OTHER_CHAIN_WORDS.test(compact(raw))) return known;
  const name = compact(raw);
  if (name.length < 4 || /[0-9]/.test(name)) return undefined;
  if (OTHER_CHAIN_SLIPS.has(name)) return undefined;
  const near = nearestOf(name, NETWORK_NEAR);
  return near !== undefined && near.unique && near.d <= Math.max(1, Math.floor(name.length / 3)) && plausibleSlip(name, near.name) ? near.key : undefined;
}

/** Every route key a body may name as `baseline_provider`, sorted. */
export const RECTA_PROVIDER_KEYS: readonly string[] = Object.freeze(["across", "cctp_v2_fast", "cctp_v2_standard", "chainflip", "debridge_dln", "lifi", "relay", "stargate_v2", "thorchain", "usdg_oft", "usdt0"]);
/** Names for each route (compacted). Never «cctp» or «cctp v2» alone (fast or standard), never a token's name. */
const PROVIDER_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  lifi: ["lifiprotocol", "lifiapi", "jumper", "jumperexchange"],
  across: ["acrossprotocol", "acrossbridge"],
  stargate_v2: ["stargatev2", "stargatefinancev2"],
  cctp_v2_standard: ["cctpstandard", "cctpv2standardtransfer", "cctpstandardtransfer"],
  cctp_v2_fast: ["cctpfast", "cctpv2fasttransfer", "cctpfasttransfer"],
  relay: ["relaylink", "relayprotocol"],
  usdt0: ["usdt0oft", "usdt0bridge"],
  usdg_oft: ["usdgoft"],
  debridge_dln: ["debridge", "dln", "debridgedln"],
  thorchain: ["thorchainswap"],
  chainflip: [],
});
/** Long route names a slip is measured against. */
const PROVIDER_NEAR: ReadonlyMap<string, string> = new Map([["chainflip", "chainflip"], ["thorchain", "thorchain"], ["debridge", "debridge_dln"], ["stargatev2", "stargate_v2"], ["acrossprotocol", "across"]]);
/** Other bridges, never read as one of Recta's routes («Starkgate», «Stargate v1», «op bridge»). */
const OTHER_ROUTE_WORDS = /(starkgate|v1|opbridge|zkbridge|hop|synapse|orbiter|cbridge|wormhole|allbridge|meson|rhino|squid|socket|bungee|mayan|symbiosis|connext|everclear|native|canonical|official)/;
/** Other names one slip from a route's (Tor, a clip): never read from a slip. */
const OTHER_ROUTE_SLIPS: ReadonlySet<string> = new Set(["torchain", "chainclip", "chainslip", "ebridge", "rebridge"]);
const PROVIDER_BY_NAME: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  for (const key of RECTA_PROVIDER_KEYS) {
    m.set(compact(key), key);
    for (const alias of PROVIDER_ALIASES[key] ?? []) m.set(alias, key);
  }
  // «Stargate» alone: v2 is the only Stargate in service.
  if (RECTA_PROVIDER_KEYS.includes("stargate_v2")) m.set("stargate", "stargate_v2");
  if (RECTA_PROVIDER_KEYS.includes("across")) m.set("across", "across");
  return m;
})();
/** The route key a name means («LI.FI», «Stargate», «deBridge»), or undefined; with `near`, one slip in a name of 7
 *  letters or more («Stargte v2», «Chainfilp»). */
export function providerKeyOf(raw: unknown, options: ReadOptions = {}): string | undefined {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_NAME || !readable(raw)) return undefined;
  const name = compact(raw.trim());
  if (OTHER_ROUTE_WORDS.test(name) || OTHER_ROUTE_SLIPS.has(name)) return undefined;
  const hit = PROVIDER_BY_NAME.get(name);
  if (hit !== undefined || options.near !== true || name.length < 7) return hit;
  const near = nearestOf(name, PROVIDER_NEAR);
  if (near === undefined || !near.unique || near.d > 1 || !plausibleSlip(name, near.name)) return undefined;
  const target = near.name;
  return target.replace(/[^0-9]/g, "") === name.replace(/[^0-9]/g, "") ? near.key : undefined;
}

/**
 * An amount as Recta's decimal string. Always: a number, or a canonical decimal with spaces around it. With `near`, as
 * people write it: «1,000,000», «1,000.50», «1.000,50», «1,5», «$1000», «1000 USDC» (the unit must be the source
 * asset, or USD/dollars for a stablecoin). A single dot is always the decimal point («0.001», «1.234»). A single comma
 * followed by exactly three digits («1,234») is ambiguous and never read.
 */
export function amountTextOf(raw: unknown, sourceAsset?: string, options: ReadOptions = {}): string | undefined {
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 && CANONICAL_AMOUNT.test(String(raw)) ? String(raw) : undefined;
  if (typeof raw !== "string" || raw.length > 64) return undefined;
  const trimmed = raw.trim();
  if (CANONICAL_AMOUNT.test(trimmed)) return trimmed;
  if (options.near !== true) return undefined;
  let t = trimmed.replace(/^\$\s*/, "");
  const usdSign = t !== trimmed;
  const unit = /^(.*?[0-9.,])\s*([A-Za-z₮][A-Za-z0-9_.₮]*)$/.exec(t);
  if (unit !== null) {
    const unitKey = assetKeyOf(unit[2]);
    const stable = sourceAsset !== undefined && /^(USDC|USDT|USDG)/.test(sourceAsset);
    const sameAsset = unitKey !== undefined && sourceAsset !== undefined && (unitKey === sourceAsset || sourceAsset.startsWith(`${unitKey}_`));
    if (!(sameAsset || (stable && /^(usd|dollars?)$/i.test(unit[2]!)))) return undefined;
    t = unit[1]!.trim();
  }
  if (usdSign && sourceAsset !== undefined && !/^(USDC|USDT|USDG)/.test(sourceAsset)) return undefined;
  t = t.replace(/(?<=[0-9])[ _  ](?=[0-9]{3}(?![0-9]))/g, "");
  if (/^[1-9][0-9]{0,2}(,[0-9]{3}){2,}(\.[0-9]+)?$/.test(t) || /^[1-9][0-9]{0,2}(,[0-9]{3})+\.[0-9]+$/.test(t)) t = t.replace(/,/g, "");
  else if (/^[1-9][0-9]{0,2}(\.[0-9]{3}){2,}(,[0-9]+)?$/.test(t) || /^[1-9][0-9]{0,2}(\.[0-9]{3})+,[0-9]+$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^[0-9]+,([0-9]{1,2}|[0-9]{4,})$/.test(t)) t = t.replace(",", ".");
  if (/^\.[0-9]+$/.test(t)) t = `0${t}`;
  return CANONICAL_AMOUNT.test(t) && !/^0+(\.0*)?$/.test(t) ? t : undefined;
}

/** The four corridor fields. */
export const CORRIDOR_NAME_FIELDS = ["source_network", "source_asset", "destination_network", "destination_asset"] as const;
type CorridorNameField = (typeof CORRIDOR_NAME_FIELDS)[number];
const networkOfField = (field: CorridorNameField): "source_network" | "destination_network" => (field.startsWith("source") ? "source_network" : "destination_network");

/** Reads one corridor field's value as its key, with the side's own network read first for an asset. */
export function corridorKeyOf(field: CorridorNameField, raw: unknown, values: Readonly<Record<string, unknown>>, options: ReadOptions = {}): string | undefined {
  if (field.endsWith("_network")) return networkKeyOf(raw, options);
  return assetKeyOf(raw, networkKeyOf(values[networkOfField(field)], options), options);
}

/**
 * What a refusal of an unknown network or asset adds: the valid keys and, when one is close, the key it most likely
 * meant. Public text (BIT-OPS-207).
 */
export function unknownNameHelpOf(field: string, raw: unknown, values: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  const isNetwork = field.endsWith("_network");
  const side = field.startsWith("source") ? "source_network" : "destination_network";
  const suggestion = isNetwork ? closestNetworkOf(raw) : assetKeyOf(raw, networkKeyOf(values[side], { near: true }), { near: true });
  return {
    ...(suggestion === undefined || suggestion === raw ? {} : { did_you_mean: suggestion }),
    valid_networks: RECTA_NETWORK_KEYS,
    valid_assets: RECTA_ASSET_KEYS,
    names_note: NAMES_NOTE,
  };
}

/** Public text (BIT-OPS-207): the guides' line on names. */
export const NAMES_LINE = "Names: in the free checks (preflight, trial, fit check, saving odds, template), write networks, assets and routes as you know them, in any case or spelling (\"Ethereum Mainnet\", \"BSC\", \"Arbitrum One\", a chain ID such as 8453, a CAIP-2 id such as \"eip155:8453\", \"Tether\", \"LI.FI\", a slip in a longer name such as \"Etherium\"), and amounts as \"1,000,000\" or \"1000 USDC\". Recta reads them as its own keys (the service descriptor and the MCP tools list them) and says what it read in `normalized` or `names_read`; a name it cannot read is answered with the valid ones and the closest. Anything that gets a route or is signed reads only exact names (any case, listed names, chain IDs): use the keys the free checks gave you.";

/** Public text (BIT-OPS-207): how names are read. */
export const NAMES_NOTE = "Networks and assets are read by name in any case or spelling Recta recognises (e.g. \"Ethereum Mainnet\", \"ETH\", \"BSC\", \"Arbitrum One\", chain ID 8453, \"eip155:8453\"; \"usdt\" or \"Tether\"). The keys above are the canonical ones; the fit check lists which pairs are covered.";

/** One value Recta read as another key: listed in the answer, so the agent sees what was understood. */
export interface NameRead { readonly field: string; readonly from: unknown; readonly to: string }

/** Public text (BIT-OPS-207): the note beside `names_read`. */
export const NAMES_READ_NOTE = "Recta read these values as the names it uses. Check them; the signed evaluation takes only these canonical names.";

/**
 * A free helper's query value (fit check, saving odds, template) as its key. `value` is the key when the name is
 * recognised; a well-formed name Recta does not know is kept as it was written (in its case) so the helper can answer
 * that it is not covered; anything else is undefined (refused with the valid names). `read` is set when the key differs
 * from the value in more than case.
 */
export function readQueryName(field: string, raw: string | null, values: Readonly<Record<string, unknown>>): { readonly value?: string; readonly read?: NameRead } {
  if (raw === null) return {};
  const near = { near: true } as const;
  const key = field === "baseline_provider" ? providerKeyOf(raw, near) : (CORRIDOR_NAME_FIELDS as readonly string[]).includes(field) ? corridorKeyOf(field as CorridorNameField, raw, values, near) : undefined;
  if (key !== undefined) return { value: key, ...(raw.toLowerCase() === key.toLowerCase() ? {} : { read: { field, from: raw, to: key } }) };
  if (!/^[A-Za-z0-9_]{1,40}$/.test(raw)) return {};
  return { value: field.endsWith("_asset") ? raw.toUpperCase() : raw.toLowerCase() };
}

/** Public text (BIT-OPS-207): a free helper's refusal of a name it could not read. */
export function unknownQueryNameMessage(field: string, params: readonly string[]): string {
  return `${field} was not recognised. Give ${params.join(", ")} as query parameters: a network from valid_networks and an asset from valid_assets (any case, a common name, a chain ID or a CAIP-2 id also works); did_you_mean, when present, is the closest name.`;
}

/** A closed value («any», «Finality bound», «finality-bound») as the one of `allowed` it names; null stays null; a value
 *  that names none is returned as given, for the caller's own refusal. */
export function enumValueOf<T extends string>(raw: string | null, allowed: readonly T[]): T | string | null {
  if (raw === null) return null;
  return allowed.find((a) => compact(a) === compact(raw)) ?? raw;
}

/** BIT-OPS-187: one value of a body read in its canonical form. */
export interface PreflightNormalizedField { readonly field: string; readonly from: unknown; readonly to: string }
const CANONICAL_AMOUNT = /^(0|[1-9][0-9]*)(\.[0-9]+)?$/;
/** BIT-OPS-201: camelCase field names (as @recta/client ≤ 0.1.10 sent them) to Recta's own. */
const PREFLIGHT_CAMEL_CASE_FIELDS: Readonly<Record<string, string>> = Object.freeze({
  sourceNetwork: "source_network", sourceAsset: "source_asset", destinationNetwork: "destination_network",
  destinationAsset: "destination_asset", baselineProvider: "baseline_provider",
});

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * BIT-OPS-187 / BIT-OPS-207: an unsigned body (preflight, trial, free route, x402 route) read as the agent meant it:
 * camelCase field names, any name of a network, asset or route, the amount as people write it and the constraint classes
 * in any case. Each change is listed; a value Recta cannot read is left (trimmed, in the key's case) for the usual
 * refusal, which then lists the valid names.
 */
export function preflightNormalizedOf(body: unknown, options: ReadOptions = {}): { readonly body: unknown; readonly normalized: readonly PreflightNormalizedField[] } {
  if (!isRecord(body)) return { body, normalized: [] };
  const out: Record<string, unknown> = { ...body };
  const normalized: PreflightNormalizedField[] = [];
  const set = (field: string, to: string) => {
    if (out[field] === to) return;
    normalized.push({ field, from: out[field], to });
    out[field] = to;
  };
  // BIT-OPS-201 (owner Ok 2026-11-21): @recta/client 0.1.10 and earlier sent camelCase names as given (BIT-OPS-196). A
  // camelCase name is read under Recta's name when that name is absent; both present is left to the usual checks.
  for (const [camel, field] of Object.entries(PREFLIGHT_CAMEL_CASE_FIELDS)) {
    if (!(camel in out)) continue;
    if (field in out) continue;
    out[field] = out[camel];
    delete out[camel];
    normalized.push({ field: camel, from: camel, to: field });
  }
  // BIT-OPS-207 (Miguel, 2026-12-05): names read as meant (exact readings always; slips and written amounts only with
  // `near`). A value Recta cannot read is left exactly as sent, for the usual refusal with the valid names; so reading
  // twice gives the same body.
  for (const field of ["source_network", "destination_network"] as const) {
    const key = networkKeyOf(out[field], options);
    if (key !== undefined) set(field, key);
  }
  for (const field of ["source_asset", "destination_asset"] as const) {
    const key = corridorKeyOf(field, out[field], out, options);
    if (key !== undefined) set(field, key);
  }
  const provider = providerKeyOf(out["baseline_provider"], options);
  if (provider !== undefined) set("baseline_provider", provider);
  const text = amountTextOf(out["amount"], typeof out["source_asset"] === "string" ? out["source_asset"] : undefined, options);
  if (text !== undefined) set("amount", text);
  // The classes at the top level, as the MCP tools take them, and inside `constraints`.
  for (const [k, allowed] of CLASS_FIELDS) {
    const v = out[k];
    if (typeof v !== "string") continue;
    const to = enumValueOf(v, allowed);
    if (to !== null) set(k, to);
  }
  const constraints = out["constraints"];
  if (isRecord(constraints)) {
    const fixed: Record<string, unknown> = { ...constraints };
    for (const [k, allowed] of [...CLASS_FIELDS, ["destination_execution", ["AGENT_CAN_EXECUTE", "NONE"]] as const]) {
      const v = fixed[k];
      if (typeof v !== "string") continue;
      const to = enumValueOf(v, allowed);
      if (to !== null && to !== v) { normalized.push({ field: `constraints.${k}`, from: v, to }); fixed[k] = to; }
    }
    if (normalized.some((n) => n.field.startsWith("constraints."))) out["constraints"] = fixed;
  }
  return { body: normalized.length === 0 ? body : out, normalized };
}
const CLASS_FIELDS = [["guarantee_class", ["COMMITTED_ENFORCED", "ANY"]], ["latency_class", ["SECONDS", "MINUTES", "FINALITY_BOUND", "ANY"]]] as const;
