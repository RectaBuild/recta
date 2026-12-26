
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

/** Every network key Recta serves (as of BIT-ARCH-142, 2026-12-26), sorted. Kept equal to api.recta.build's lists. */
export const RECTA_NETWORK_KEYS: readonly string[] = Object.freeze(["arbitrum", "arc", "avalanche", "base", "bitcoin_l1", "bnb_chain", "ethereum", "hyperevm", "ink", "linea", "monad", "optimism", "plasma", "polygon", "robinhood_chain", "solana_mainnet", "tempo", "tron_mainnet", "unichain"]);
/** A network key, for editors that offer it as a choice; any other name is still read (`networkKeyOf`). */
export type RectaNetwork = "arbitrum" | "arc" | "avalanche" | "base" | "bitcoin_l1" | "bnb_chain" | "ethereum" | "hyperevm" | "ink" | "linea" | "monad" | "optimism" | "plasma" | "polygon" | "robinhood_chain" | "solana_mainnet" | "tempo" | "tron_mainnet" | "unichain";
/** An asset key. */
export type RectaAsset = "BTC" | "ETH" | "PATHUSD" | "USDC" | "USDC_BINANCE_PEG" | "USDC_STARGATE" | "USDG" | "USDT" | "USDT_BINANCE_PEG" | "USDT_OP_BRIDGED";
/** A route key. */
export type RectaProvider = "across" | "cctp_v2_fast" | "cctp_v2_standard" | "chainflip" | "debridge_dln" | "lifi" | "relay" | "stargate_v2" | "thorchain" | "usdg_oft" | "usdt0";
/** Every asset key Recta serves, sorted. */
export const RECTA_ASSET_KEYS: readonly string[] = Object.freeze(["BTC", "ETH", "PATHUSD", "USDC", "USDC_BINANCE_PEG", "USDC_STARGATE", "USDG", "USDT", "USDT_BINANCE_PEG", "USDT_OP_BRIDGED"]);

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
  arc: 5042, plasma: 9745, tempo: 4217, base: 8453, arbitrum: 42161, avalanche: 43114, ink: 57073, linea: 59144,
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
  plasma: ["plasmamainnet", "xpl"],
  tempo: ["tempomainnet"],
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
const FILLER_WORDS: ReadonlySet<string> = new Set(["mainnet", "network", "blockchain", "chain", "main", "net", "the", "l1", "evm", "one", "l2", "layer2", "rollup"]);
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
const OTHER_CHAIN_SLIPS: ReadonlySet<string> = new Set(["ethereal", "eternum", "bytecoin", "litcoin", "lightcoin", "inichain", "gonad", "nomad", "linear", "alinea", "arbitrumnova", "bitcoins"]);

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
  const idKept = kept.filter((w) => w !== "id" && w !== "chainid");
  if (idKept.length === 1 && /^[0-9]+$/.test(idKept[0]!)) {
    // Fable N3: only filler words around the ID («chain 8453», «chain id 8453»), nothing else.
    const id = networkOfChainId(idKept[0]!);
    return id !== undefined && /^[a-z0-9 ]+$/.test(name.trim()) && words.every((w) => w === idKept[0] || ["chain", "id", "chainid"].includes(w)) ? id : undefined;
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
  const key = slipOf(form, NETWORK_NEAR);
  return key !== undefined && fits(key) ? key : undefined;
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
/**
 * BIT-OPS-230 (clean-agent test, 25-dic): an agent used to LI.FI-style tools names the token by its contract address
 * (`fromToken: "0xdAC1…"`). The address of a token Recta serves, on the network the request names, is read as its key.
 */
const ASSET_BY_ADDRESS: ReadonlyMap<string, string> = new Map([
  ["ethereum:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", "USDC"],
  ["linea:0x176211869ca2b568f2a7d4ee941e073a821ee1ff", "USDC"],
  ["base:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", "USDC"],
  ["arbitrum:0xaf88d065e77c8cc2239327c5edb3a432268e5831", "USDC"],
  ["optimism:0x0b2c639c533813f4aa9d7837caf62653d097ff85", "USDC"],
  ["unichain:0x078d782b760474a361dda0af3839290b0ef57ad6", "USDC"],
  ["ink:0x2d270e6886d130d724215a266106e6832161eaed", "USDC"],
  ["polygon:0x3c499c542cef5e3811e1192ce70d8cc03d5c3359", "USDC"],
  ["avalanche:0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e", "USDC"],
  ["hyperevm:0xb88339cb7199b77e23db6e890353e22632ba630f", "USDC"],
  ["monad:0x754704bc059f8c67012fed69bc8a327a5aafb603", "USDC"],
  ["arc:0x3600000000000000000000000000000000000000", "USDC"],
  ["ethereum:0xdac17f958d2ee523a2206206994597c13d831ec7", "USDT"],
  ["arbitrum:0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9", "USDT"],
  ["optimism:0x01bff41798a0bcf287b996046ca68b395dbc1071", "USDT"],
  ["polygon:0xc2132d05d31c914a87c6611c10748aeb04b58e8f", "USDT"],
  ["unichain:0x9151434b16b9763660705744891fa906f660ecc5", "USDT"],
  ["ink:0x0200c29006150606b650577bbe7b6248f58470c1", "USDT"],
  ["plasma:0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb", "USDT"],
  ["bnb_chain:0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d", "USDC_BINANCE_PEG"],
  ["ethereum:0xe343167631d89b6ffc58b88d6b7fb0228795491d", "USDG"],
  ["robinhood_chain:0x5fc5360d0400a0fd4f2af552add042d716f1d168", "USDG"],
  ["optimism:0x94b008aa00579c1307b0ef2c499ad98a8ce58e58", "USDT_OP_BRIDGED"],
  ["bnb_chain:0x55d398326f99059ff775485246999027b3197955", "USDT_BINANCE_PEG"],
  ["tempo:0x20c000000000000000000000b9537d11c60e8b50", "USDC_STARGATE"],
  ["tempo:0x20c0000000000000000000000000000000000000", "PATHUSD"],
]);

export function assetKeyOf(raw: unknown, network?: string, options: ReadOptions = {}): string | undefined {
  if (typeof raw === "string" && /^0x[0-9a-fA-F]{40}$/.test(raw.trim())) {
    return network === undefined ? undefined : ASSET_BY_ADDRESS.get(`${network}:${raw.trim().toLowerCase()}`);
  }
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_NAME || !readable(raw.replace(/₮/g, "t"))) return undefined;
  // «USD₮0», as Tether's own contracts name USDT0.
  const name = compact(raw.trim().replace(/₮/g, "t"));
  const onNetwork = network === undefined ? undefined : PLAIN_ON_NETWORK[network]?.[name];
  if (onNetwork !== undefined) return onNetwork;
  const key = ASSET_BY_NAME.get(name);
  if (key !== undefined) return pegOn(key, network);
  if (options.near !== true || name.length < 5 || /[0-9]/.test(name) || OTHER_TOKEN_WORDS.test(name)) return undefined;
  const nearKey = slipOf(name, ASSET_NEAR);
  if (nearKey === undefined) return undefined;
  const near = { key: nearKey };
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
  // Fable #456 E2: the whole name plus more letters is another name («Bitcoin LN», «EthereumMax»), unless the last letter
  // is only repeated («bitcoinn»).
  if (written.length > target.length && written.startsWith(target)) return [...written.slice(target.length)].every((c) => c === target.at(-1));
  return true;
}

/** How a name sounds: «th» is «t», «ph» is «f», «y» is «i», «k» and «q» are «c», doubled letters are one («eterum» and
 *  «ethereum», «polygon» and «poligon», «arbitrrum» and «arbitrum»). */
const sound = (s: string): string => s.replace(/ph/g, "f").replace(/h/g, "").replace(/y/g, "i").replace(/[kq]/g, "c").replace(/(.)\1+/g, "$1");

/**
 * Miguel, 2026-12-05 («si alguien escribe eterum»): the key a slip means. Read when the name is one slip from a long name
 * (two in a name of 8 letters or more), or one slip from how it sounds («eterum», «arbitrom», «poligon»); the first letter
 * must match, the nearest name must be the only one that near and every other key must be clearly farther (two slips
 * more), so no slip can mean two networks.
 */
function slipOf(written: string, names: ReadonlyMap<string, string>): string | undefined {
  // Fable #456: the first letter and the «name plus letters» rule are checked on what was written AND on the sound form
  // («HUSD coin» is not USD Coin); two slips only when both names have 8 letters or more (10 by sound).
  const pick = (w: string, entries: ReadonlyArray<{ readonly n: string; readonly raw: string; readonly k: string }>, twoFrom: number): string | undefined => {
    let best: { key: string; name: string; raw: string; d: number } | undefined;
    let other = 99;
    const scored = entries.map((e) => ({ ...e, d: distance(w, e.n) })).sort((a, b) => a.d - b.d);
    for (const x of scored) {
      if (best === undefined) best = { key: x.k, name: x.n, raw: x.raw, d: x.d };
      else if (x.k !== best.key) { other = x.d; break; }
    }
    if (best === undefined) return undefined;
    const limit = Math.min(w.length, best.name.length) >= twoFrom ? 2 : 1;
    if (best.d > limit || !plausibleSlip(w, best.name) || !plausibleSlip(written, best.raw)) return undefined;
    return other - best.d >= (best.d >= 2 ? 3 : 2) ? best.key : undefined;
  };
  const entries = [...names].map(([n, k]) => ({ n, raw: n, k }));
  return pick(written, entries, 8) ?? pick(sound(written), entries.map((e) => ({ ...e, n: sound(e.n) })), 10);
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
  stargate_v2: ["stargatev2", "stargate2", "stargatefinancev2"],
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
const PROVIDER_NEAR: ReadonlyMap<string, string> = new Map([["chainflip", "chainflip"], ["thorchain", "thorchain"], ["debridge", "debridge_dln"], ["stargate", "stargate_v2"], ["stargatev2", "stargate_v2"], ["acrossprotocol", "across"]]);
/** Other bridges, never read as one of Recta's routes («Starkgate», «Stargate v1», «op bridge»). */
const OTHER_ROUTE_WORDS = /(stargaze|defi|accessprotocol|starkgate|v1|opbridge|zkbridge|hop|synapse|orbiter|cbridge|wormhole|allbridge|meson|rhino|squid|socket|bungee|mayan|symbiosis|connext|everclear|native|canonical|official)/;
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
  const nearKey = slipOf(name, PROVIDER_NEAR);
  if (nearKey === undefined) return undefined;
  // Fable #456 E5: the digits must be those of one of the key's names («Stargate 2» as «stargatev2»).
  const digits = name.replace(/[^0-9]/g, "");
  return [...PROVIDER_NEAR].some(([n, k]) => k === nearKey && n.replace(/[^0-9]/g, "") === digits) ? nearKey : undefined;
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
  let t = trimmed.replace(/^(\$|usd\s*\$?|us\$)\s*/i, "");
  const usdSign = t !== trimmed;
  const stable = sourceAsset !== undefined && /^(USDC|USDT|USDG)/.test(sourceAsset);
  // «1000 USDC», «1k usdc», «1.5 million dollars»: the unit must be the source asset (or USD for a stablecoin).
  // «1e3», «2.5E6» (an exponent, not a unit).
  const exponent = /^([0-9]+(?:\.[0-9]+)?)e\+?([0-9]{1,2})$/i.exec(t);
  if (exponent !== null) {
    const out = shiftDecimal(exponent[1]!, Number(exponent[2]));
    return CANONICAL_AMOUNT.test(out) && !/^0+(\.0*)?$/.test(out) ? out : undefined;
  }
  const unit = /^(.*?[0-9.,a-z])\s+([A-Za-z₮][A-Za-z0-9_.₮]*)$/i.exec(t) ?? /^(.*?[0-9.,])([A-Za-z₮][A-Za-z0-9_.₮]*)$/i.exec(t);
  if (unit !== null && !Object.hasOwn(MULTIPLIERS, unit[2]!.toLowerCase())) {
    const unitKey = assetKeyOf(unit[2]);
    const sameAsset = unitKey !== undefined && sourceAsset !== undefined && (unitKey === sourceAsset || sourceAsset.startsWith(`${unitKey}_`));
    if (!(sameAsset || (stable && /^(usd|dollars?|bucks)$/i.test(unit[2]!)))) return undefined;
    t = unit[1]!.trim();
  }
  if (usdSign && sourceAsset !== undefined && !stable) return undefined;
  // BIT-OPS-208: «1k», «2.5K», «1m», «1.5 million», «10 thousand».
  const scaled = /^(.*?[0-9.,])\s*([A-Za-z]+)$/.exec(t);
  let multiplier = 0;
  if (scaled !== null) {
    if (!Object.hasOwn(MULTIPLIERS, scaled[2]!.toLowerCase())) return undefined;
    multiplier = MULTIPLIERS[scaled[2]!.toLowerCase()]!;
    t = scaled[1]!.trim();
  }
  t = t.replace(/(?<=[0-9])[ _  '](?=[0-9]{3}(?![0-9]))/g, "");
  if (/^[1-9][0-9]{0,2}(,[0-9]{3}){2,}(\.[0-9]+)?$/.test(t) || /^[1-9][0-9]{0,2}(,[0-9]{3})+\.[0-9]+$/.test(t)) t = t.replace(/,/g, "");
  else if (/^[1-9][0-9]{0,2}(\.[0-9]{3}){2,}(,[0-9]+)?$/.test(t) || /^[1-9][0-9]{0,2}(\.[0-9]{3})+,[0-9]+$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  // BIT-OPS-208: «1,000» / «25,000» for a stablecoin is thousands (nobody writes a dollar amount with three decimals);
  // for ETH or BTC it stays ambiguous (1,234 ETH or 1.234 ETH) and is refused with both readings.
  else if (stable && /^[1-9][0-9]{0,2},[0-9]{3}$/.test(t)) t = t.replace(",", "");
  else if (/^[0-9]+,([0-9]{1,2}|[0-9]{4,})$/.test(t)) t = t.replace(",", ".");
  if (/^\.[0-9]+$/.test(t)) t = `0${t}`;
  // «1000.» (a trailing point).
  if (/^[0-9]+\.$/.test(t)) t = t.slice(0, -1);
  if (!CANONICAL_AMOUNT.test(t)) return undefined;
  const out = multiplier === 0 ? t : shiftDecimal(t, multiplier);
  return CANONICAL_AMOUNT.test(out) && !/^0+(\.0*)?$/.test(out) ? out : undefined;
}

/** «k», «thousand», «m», «mm», «million» as powers of ten. */
const MULTIPLIERS: Readonly<Record<string, number>> = Object.freeze({ k: 3, thousand: 3, thousands: 3, m: 6, mm: 6, mn: 6, mio: 6, million: 6, millions: 6 });

/** A canonical decimal times 10^places, as a canonical decimal («1.5», 3 → «1500»). */
function shiftDecimal(text: string, places: number): string {
  const [int, frac = ""] = text.split(".") as [string, string?];
  const digits = `${int}${frac}`;
  const point = int.length + places;
  const whole = (digits.length >= point ? digits.slice(0, point) : digits.padEnd(point, "0")).replace(/^0+(?=[0-9])/, "");
  const rest = digits.length > point ? digits.slice(point).replace(/0+$/, "") : "";
  return rest === "" ? whole : `${whole}.${rest}`;
}

/**
 * BIT-OPS-208: why an amount was not read, and the readings it could have, for the refusal (public text). Undefined
 * when the amount reads.
 */
export function amountHelpOf(raw: unknown, sourceAsset?: string): { readonly amount_note: string; readonly amount_could_mean?: readonly string[] } | undefined {
  if (raw === undefined || amountTextOf(raw, sourceAsset, { near: true }) !== undefined) return undefined;
  const text = typeof raw === "string" ? raw.trim() : String(raw);
  const comma = /^[1-9][0-9]{0,2},[0-9]{3}$/.exec(text);
  if (comma !== null) return { amount_note: `"${text}" could be ${text.replace(",", "")} or ${text.replace(",", ".")} ${sourceAsset ?? "tokens"}. Write it without the comma ("${text.replace(",", "")}") or with a dot for decimals ("${text.replace(",", ".")}").`, amount_could_mean: [text.replace(",", ""), text.replace(",", ".")] };
  if (typeof raw === "number" && raw <= 0) return { amount_note: "The amount must be more than zero." };
  if (/^-/.test(text)) return { amount_note: "The amount must be positive: drop the minus sign." };
  if (/^0+([.,]0*)?$/.test(text)) return { amount_note: "The amount must be more than zero." };
  return { amount_note: `Recta could not read "${text.slice(0, 64)}" as an amount. Write how many whole tokens you move, as text: "1000", "1000.50", "1,000,000", "1k" or "1000 ${sourceAsset ?? "USDC"}". Not base units (1000 USDC is "1000", not "1000000000").` };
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
export const NAMES_LINE = "Writing a request: in the free checks (preflight, trial, fit check, saving odds, template), write things as you know them. Field names: Recta's own (`source_network`, `amount`...) or common ones (`from` / `to`, `fromChain` / `toChain`, `token`, `fromToken` / `toToken`, `value`, `bridge`), in any case. Networks, assets and routes: any case or spelling (\"Ethereum Mainnet\", \"BSC\", \"Arbitrum One\", a chain ID such as 8453, a CAIP-2 id such as \"eip155:8453\", \"Tether\", \"LI.FI\", a slip in a longer name such as \"Etherium\"). Amounts in whole tokens, not base units: \"1000\", \"1,000,000\", \"1k\", \"2.5 million\" or \"1000 USDC\". In the preflight, leave out `destination_asset` to receive the same token, and with no token at all it reads USDC (USDT from Tron). In the preflight and trial, fields Recta does not use are set aside and listed in `ignored_fields`. The preflight also answers a GET with the same fields as query parameters. Recta reads all this as its own keys (the service descriptor and the MCP tools list them) and says what it read in `normalized` or `names_read`, and what it filled in `assumed`; a name it cannot read is answered with the valid ones and the closest. Anything that gets a route or is signed reads only exact names (any case, listed names, chain IDs) and Recta's own field names (the MCP signing tools, the free route and the x402 route also read the other field names, except `value`, `size` and `sum`): use the body the free checks gave you.";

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

/** BIT-OPS-208: public text for a destination asset the agent left out. */
export const SAME_TOKEN_FROM = "(not given: the same token as source_asset)";

/**
 * BIT-OPS-208: a free helper's query with its parameters under Recta's names («from», «toChain», «token», camelCase),
 * and `destination_asset` left out read as the same token as `source_asset`. Each change is listed.
 */
/** BIT-OPS-230: the `from` of a token read because none was named. */
export const NO_TOKEN_FROM = "(no token named)";

export function friendlyQueryOf(query: URLSearchParams): { readonly query: URLSearchParams; readonly read: readonly NameRead[] } {
  const out = new URLSearchParams(query);
  const read: NameRead[] = [];
  // The package's lib has no iterable URLSearchParams; forEach walks the same pairs in the same order.
  const pairs: [string, string][] = [];
  query.forEach((value, name) => { pairs.push([name, value]); });
  for (const [name, value] of pairs) {
    const field = canonicalFieldOf(name, value, { near: true });
    if (field === undefined || field === name || query.has(field) || out.has(field)) continue;
    out.set(field, value);
    out.delete(name);
    read.push({ field: name, from: name, to: field });
  }
  // BIT-OPS-230 (clean-agent test: the fit check and the template refused a missing token the preflight reads as USDC):
  // with no token named at all, the stablecoin Recta serves from that network, as the preflight does.
  if (!out.has("source_asset") && !out.has("destination_asset") && out.has("source_network")) {
    const network = networkKeyOf(out.get("source_network"), { near: true });
    const plain = network === "tron_mainnet" ? "USDT" : "USDC";
    const token = network === undefined ? plain : assetKeyOf(plain, network) ?? plain;
    out.set("source_asset", token);
    read.push({ field: "source_asset", from: NO_TOKEN_FROM, to: token });
  }
  const source = out.get("source_asset");
  if (!out.has("destination_asset") && source !== null && out.has("source_network")) {
    // Fable M5: from BNB Chain the same token elsewhere is the plain one (USDC_BINANCE_PEG -> USDC).
    const same = source.replace(/_binance_peg$/i, "");
    out.set("destination_asset", same);
    read.push({ field: "destination_asset", from: SAME_TOKEN_FROM, to: same });
  }
  return { query: out, read };
}

/** Public text (BIT-OPS-207/208): a free helper's refusal of a name it could not read, or that is missing. */
export function unknownQueryNameMessage(field: string, params: readonly string[], given?: string | null): string {
  if (given === null) return `${field} is missing. Give ${params.join(", ")} as query parameters (e.g. ?source_network=ethereum&source_asset=USDC&destination_network=arbitrum; destination_asset defaults to the same token). Any case, a common name, a chain ID or a CAIP-2 id works.`;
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
/**
 * BIT-OPS-208 (Miguel, 2026-12-05: «quiero que Recta pueda usarlo hasta el noob más tonto del mundo»): the field names
 * people and other APIs use for the same thing, compacted (lowercase, no `_`, `-` or spaces, so camelCase, kebab-case
 * and «Source Network» are one name). Only names that mean one field: `from` / `to` are a network unless their value is
 * an address (then the sender / recipient); `token`, `asset`, `currency`, `coin` and `symbol` alone name the token moved
 * (the source asset; the destination asset then defaults to the same token). Base-unit amounts (LI.FI's `fromAmount`,
 * Across's `inputAmount`) are NOT read as `amount`: the refusal says how to write it.
 */
const FIELD_NAME_ALIASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  source_network: ["sourcenetwork", "sourcechain", "source", "src", "srcchain", "srcnetwork", "from", "fromchain", "fromnetwork", "fromchainid", "sourcechainid", "srcchainid", "origin", "originchain", "originnetwork", "originchainid", "chainfrom", "networkfrom", "inputchain", "sendchain", "sendnetwork"],
  destination_network: ["destinationnetwork", "destinationchain", "destination", "dest", "destchain", "destnetwork", "dst", "dstchain", "dstnetwork", "to", "tochain", "tonetwork", "tochainid", "destinationchainid", "dstchainid", "destchainid", "target", "targetchain", "targetnetwork", "chainto", "networkto", "outputchain", "receivechain", "receivenetwork"],
  source_asset: ["sourceasset", "sourcetoken", "srcasset", "srctoken", "fromasset", "fromtoken", "fromcoin", "fromcurrency", "fromsymbol", "inputtoken", "inputasset", "tokenin", "assetin", "sendtoken", "sendasset", "selltoken", "sellasset", "token", "asset", "currency", "coin", "symbol", "tokensymbol", "assetsymbol"],
  destination_asset: ["destinationasset", "destinationtoken", "destasset", "desttoken", "dstasset", "dsttoken", "toasset", "totoken", "tocoin", "tocurrency", "tosymbol", "outputtoken", "outputasset", "tokenout", "assetout", "receivetoken", "receiveasset", "buytoken", "buyasset", "targettoken", "targetasset"],
  amount: ["amount", "qty", "quantity", "transferamount", "sendamount", "amounttosend", "amountdecimal", "amounthuman"],
  baseline_provider: ["baselineprovider", "baseline", "provider", "bridge", "route", "myroute", "yourroute", "currentroute", "usualroute", "currentprovider", "currentbridge", "compareto", "comparewith", "comparedto", "versus", "vs", "against"],
  sender: ["sender", "senderaddress", "fromaddress", "sourceaddress", "wallet", "walletaddress", "myaddress"],
  recipient: ["recipient", "recipientaddress", "receiver", "receiveraddress", "toaddress", "destinationaddress", "destaddress", "beneficiary"],
  schema: ["schema"],
  constraints: ["constraints"],
  execution_authority: ["executionauthority"],
  destination_execution_authority: ["destinationexecutionauthority"],
});
const FIELD_BY_ALIAS: ReadonlyMap<string, string> = new Map(Object.entries(FIELD_NAME_ALIASES).flatMap(([field, names]) => names.map((n) => [n, field] as const)));
/** Constraint and gas-ceiling keys, read in any case or separator («latencyClass», «Latency-Class»). */
const NESTED_FIELDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  constraints: ["guarantee_class", "latency_class", "destination_execution"],
  execution_authority: ["headroom", "source_max_fee_per_gas_wei", "source_max_priority_fee_per_gas_wei", "baseline_priority_fee_per_gas_wei", "max_compute_unit_price_micro_lamports", "max_fee_limit_sun", "max_fee_rate_sat_per_vb", "max_inputs"],
});
/** The four constraint classes may also come at the top level (as the MCP tools take them). */
const TOP_LEVEL_CLASS_FIELDS: readonly string[] = ["guarantee_class", "latency_class", "destination_execution"];
/** Amount fields that count base units (LI.FI `fromAmount`, Across `inputAmount`, 1inch/0x `amount`-in-wei names). */
export const BASE_UNIT_AMOUNT_FIELDS: ReadonlySet<string> = new Set(["fromamount", "inputamount", "amountin", "amountwei", "amountinwei", "sellamount", "srcamount", "fromamountwei", "rawamount", "amountraw", "amountatomic", "amountbaseunits"]);
const NEAR_ONLY_AMOUNT_NAMES: ReadonlySet<string> = new Set(["value", "size", "sum"]);
const ADDRESS_LIKE = /^(0x[0-9a-fA-F]{40}|T[1-9A-HJ-NP-Za-km-z]{33}|[1-9A-HJ-NP-Za-km-z]{32,44}|bc1[0-9a-z]{20,90})$/;
const compactKey = (k: string): string => k.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The canonical field a written field name means, or undefined. `value` decides `from` / `to` (an address is a party). */
export function canonicalFieldOf(name: string, value?: unknown, options: ReadOptions = {}): string | undefined {
  const key = compactKey(name);
  // A network name whose value is an address names the party («from»: "0x…", «destination»: "0x…").
  const asNetwork = FIELD_BY_ALIAS.get(key);
  if ((asNetwork === "source_network" || asNetwork === "destination_network") && typeof value === "string" && ADDRESS_LIKE.test(value.trim())) {
    // Fable re-audit N1: on routes and signed paths only «from» / «to» name a party («target», «origin» mean other things).
    if (options.near !== true && key !== "from" && key !== "to") return undefined;
    return ["from", "source", "src", "origin"].includes(key) ? "sender" : ["to", "destination", "dest", "dst", "target"].includes(key) ? "recipient" : undefined;
  }
  // Fable M3: «value», «size» and «sum» often count base units (an EVM transaction's value): read only in the free checks.
  if (NEAR_ONLY_AMOUNT_NAMES.has(key)) return options.near === true ? "amount" : undefined;
  if (TOP_LEVEL_CLASS_FIELDS.some((f) => compactKey(f) === key)) return TOP_LEVEL_CLASS_FIELDS.find((f) => compactKey(f) === key);
  return FIELD_BY_ALIAS.get(key);
}

/** Whether a field name is one of the base-unit amount names (the refusal then explains how to write `amount`). */
export function baseUnitAmountFieldOf(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  return Object.keys(body).find((k) => BASE_UNIT_AMOUNT_FIELDS.has(compactKey(k)));
}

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
  // BIT-OPS-201 (owner Ok 2026-11-21) / BIT-OPS-208: a field written under another name (camelCase, «from», «toChain»,
  // «token», «Source Network») is read under Recta's name when that name is absent; both present is left to the usual
  // checks (the free checks list the extra one as ignored).
  for (const name of Object.keys(body)) {
    const field = canonicalFieldOf(name, body[name], options);
    if (field === undefined || field === name || !(name in out)) continue;
    if (field in out) continue;
    out[field] = out[name];
    delete out[name];
    normalized.push({ field: name, from: name, to: field });
  }
  // Constraint and gas-ceiling keys in any case («latencyClass»).
  for (const [parent, fields] of Object.entries(NESTED_FIELDS)) {
    const inner = out[parent];
    if (!isRecord(inner)) continue;
    const fixed: Record<string, unknown> = { ...inner };
    let changed = false;
    for (const name of Object.keys(inner)) {
      const field = fields.find((f) => compactKey(f) === compactKey(name));
      if (field === undefined || field === name || field in fixed) continue;
      fixed[field] = fixed[name];
      delete fixed[name];
      normalized.push({ field: `${parent}.${name}`, from: name, to: field });
      changed = true;
    }
    if (changed) out[parent] = fixed;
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
