// Motor principal portado fielmente do iptv_br_manager_v2.py para React Native / Android

export type StreamStatus = 'online' | 'offline' | 'inválido' | 'não testado';
export type ReplacementStatus =
  | 'não buscado'
  | 'substituído'
  | 'substituído (revisar)'
  | 'sem substituto';

export interface Channel {
  name: string;
  url: string;
  group: string;
  logo: string;
  tvgId: string;
  source: string;
  status: StreamStatus;
  latencyMs: number | null;
  httpHeaders: Record<string, string>;
  extraLines: string[];
}

export interface MyChannel extends Channel {
  replacementUrl: string | null;
  replacementName: string | null;
  replacementStatus: ReplacementStatus;
}

export const SOURCES: Record<string, string> = {
  'iptv-org (Brasil)': 'https://raw.githubusercontent.com/iptv-org/iptv/master/streams/br.m3u',
  'iptv-org (Categorizada)': 'https://iptv-org.github.io/iptv/countries/br.m3u',
  'iptv-com (Brasil, PT-BR)': 'https://raw.githubusercontent.com/iptv-com/iptv/main/lists/brazil.m3u',
  'Free-TV (Brasil)': 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_brazil.m3u8',
};

export const EPG_BR_URL = 'https://epgshare01.online/epgshare01/epg_ripper_BR1.xml.gz';
export const MAX_LIST_BYTES = 25 * 1024 * 1024;
export const TEST_TIMEOUT_MS = 6500;
export const TEST_WORKERS = 14;
export const TEST_MAX_PER_HOST = 2;

const ATTR_RE = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
const KEEP_DIRECTIVES = ['#EXTVLCOPT', '#KODIPROP', '#EXTGRP', '#EXTHTTP'];

// Normalização idêntica à v2 Python
export function stripAccents(str: string): string {
  return (str || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
}

export function normalizeChannelName(name: string): string {
  let s = stripAccents(name).toUpperCase();
  s = s.replace(/\b(HD|FHD|UHD|SD|4K|H265|H264|1080P|720P|TV)\b/g, ' ');
  s = s.replace(/[^A-Z0-9]+/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

export function normalizeChannelNameKeepTv(text: string): string {
  let s = stripAccents(text).toUpperCase();
  s = s.replace(/[^A-Z0-9]+/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

const CATEGORY_RULES: Array<[string, RegExp]> = [
  ['Pública / Governo', /\bCAMARA\b|\bSENADO\b|\bASSEMBLEIA\b|\bALESP\b|\bALERJ\b|LEGISLAT|\bGOVERNO\b|\bTV JUSTICA\b|\bSTF\b|\bPUBLIC\b|\bTV BRASIL\b/],
  ['Notícias', /\bNEWS\b|NOTICIA|JORNAL|GLOBONEWS|\bCNN\b|\bBM C\b/],
  ['Esportes', /\bSPORT|ESPORTE|FUTEBOL|FOOTBALL|SOCCER|\bESPN\b|PREMIERE|COMBATE|\bDAZN\b|\bGOLF\b|\bUFC\b|\bNBA\b|\bF1\b/],
  ['Infantil / Animação', /KIDS|INFANT|CHILDREN|CARTOON|DISNEY|\bNICK|GLOOB|\bBABY|DESENHO|\bTURMA\b|PEPPA|\bTOON|\bANIME|ANIMATION|ANIMACAO/],
  ['Documentários', /DOCUMENT|\bDOC\b|DISCOVERY|\bHISTORY\b|HISTORIA|NAT GEO|NATIONAL GEOGRAPHIC|ANIMAL PLANET|CURIOSITY|NATURE|NATUREZA|\bSCIENCE|CIENCIA/],
  ['Filmes e Séries', /MOVIE|FILME|\bFILMS?\b|CINEMA|\bCINE\b|\bSERIES\b|TELECINE|\bHBO\b|MEGAPIX|\bAXN\b|\bTCM\b/],
  ['Música / Rádio', /MUSIC|MUSICA|\bMTV\b|\bHITS?\b|\bVEVO\b|CLIPE|SERTANEJ|\bFUNK\b|\bROCK\b|\bPAGODE|\bRADIO\b|\bFM\b/],
  ['Religioso', /RELIGI|GOSPEL|CATOLIC|CANCAO NOVA|REDE VIDA|APARECIDA|IGREJA|\bJESUS\b|\bDEUS\b|BIBLIA|EVANGEL|SHALOM|PAI ETERNO|\bRIT\b|CRISTA|\bCRISTO\b|NOVO TEMPO/],
  ['Educação / Cultura', /EDUCA|CULTURA|CULTURE|\bESCOLA\b|UNIVERSIDADE|UNIVESP|UNIVERSITARI/],
  ['Compras', /SHOP|COMPRAS|OFERTA|LEILAO|\bQVC\b|MARKETPLACE/],
  ['Economia / Negócios', /BUSINESS|FINANCE|FINANCA|ECONOMIA|\bBOLSA\b/],
  ['Estilo de vida', /LIFESTYLE|\bCOOK|COZINHA|CULINARIA|\bFOOD\b|FASHION|\bMODA\b|TRAVEL|VIAGEM|SAUDE|HEALTH|WEATHER|\bGNT\b/],
  ['Variedades', /ENTERTAIN|VARIEDADE|GENERAL|ENTRETENIMENTO|FAMILY|\bGLOBO\b|\bSBT\b|\bRECORD\b|\bBAND\b|REDE ?TV|\bGAZETA\b|\bABERTA\b/],
];

export function classifyChannel(name: string, group = '', tvgId = ''): string {
  const g = normalizeChannelNameKeepTv(group);
  if (g && !['UNDEFINED', 'OTHER', 'OTHERS', 'OUTROS'].includes(g)) {
    for (const [label, rx] of CATEGORY_RULES) {
      if (rx.test(g)) return label;
    }
  }
  const text = normalizeChannelNameKeepTv(`${name} ${tvgId}`);
  for (const [label, rx] of CATEGORY_RULES) {
    if (rx.test(text)) return label;
  }
  return 'Outros';
}

function splitExtinf(line: string): [string, string] {
  const body = line.slice('#EXTINF:'.length);
  let inQuotes = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      return [body.slice(0, i), body.slice(i + 1).trim()];
    }
  }
  return [body, ''];
}

function headersFromDirectives(extraLines: string[]): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of extraLines) {
    if (line.toLowerCase().startsWith('#extvlcopt:')) {
      const opt = line.slice(line.indexOf(':') + 1);
      const eq = opt.indexOf('=');
      if (eq !== -1) {
        const key = opt.slice(0, eq).trim().toLowerCase();
        const val = opt.slice(eq + 1).trim();
        if (key === 'http-user-agent' && val) headers['User-Agent'] = val;
        else if ((key === 'http-referrer' || key === 'http-referer') && val) headers['Referer'] = val;
      }
    }
  }
  return headers;
}

export function parseM3u(text: string, sourceLabel: string): Channel[] {
  const channels: Channel[] = [];
  let pendingAttrs: Record<string, string> = {};
  let pendingName = '';
  let pendingExtra: string[] = [];
  let expectingUrl = false;

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#EXTM3U')) continue;

    if (line.startsWith('#EXTINF')) {
      const [attrsPart, parsedName] = splitExtinf(line);
      pendingName = parsedName;
      pendingAttrs = {};
      ATTR_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = ATTR_RE.exec(attrsPart)) !== null) {
        pendingAttrs[m[1]] = m[2];
      }
      pendingExtra = [];
      expectingUrl = true;
      continue;
    }

    if (line.startsWith('#')) {
      if (expectingUrl && KEEP_DIRECTIVES.some((d) => line.startsWith(d))) {
        pendingExtra.push(line);
      }
      continue;
    }

    if (expectingUrl && (line.startsWith('http://') || line.startsWith('https://'))) {
      let group = pendingAttrs['group-title'] || '';
      if (!group) {
        for (const d of pendingExtra) {
          if (d.startsWith('#EXTGRP:')) {
            group = d.slice('#EXTGRP:'.length).trim();
            break;
          }
        }
      }
      channels.push({
        name: pendingName || '(sem nome)',
        url: line,
        group,
        logo: pendingAttrs['tvg-logo'] || '',
        tvgId: pendingAttrs['tvg-id'] || '',
        source: sourceLabel,
        status: 'não testado',
        latencyMs: null,
        httpHeaders: headersFromDirectives(pendingExtra),
        extraLines: [...pendingExtra],
      });
      expectingUrl = false;
      pendingName = '';
      pendingAttrs = {};
      pendingExtra = [];
    }
  }
  return channels;
}

export async function fetchM3uList(url: string): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const resp = await fetch(url, { signal: ctrl.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const contentLength = Number(resp.headers.get('content-length') || '0');
    if (contentLength > MAX_LIST_BYTES) {
      throw new Error('Lista maior que o limite de 25 MB.');
    }
    const text = await resp.text();
    if (text.length > MAX_LIST_BYTES) {
      throw new Error('Lista maior que o limite de 25 MB.');
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isSupportedStreamUrl(url: string): boolean {
  const host = getHostname(url);
  if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtu.be'].includes(host)) {
    return false;
  }
  return true;
}

function resolveUrl(base: string, relative: string): string {
  try {
    return new URL(relative, base).toString();
  } catch {
    return relative;
  }
}

function hlsFirstSegment(playlistText: string, baseUrl: string): string | null {
  for (const raw of playlistText.split(/\r?\n/)) {
    const line = raw.trim();
    if (line && !line.startsWith('#')) {
      return resolveUrl(baseUrl, line);
    }
  }
  return null;
}

function looksLikeHtml(headText: string, contentType: string): boolean {
  if ((contentType || '').toLowerCase().includes('text/html')) return true;
  const trimmed = headText.trimStart().slice(0, 200).toLowerCase();
  return trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html');
}

async function fetchStreamProbe(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<{ headText: string; contentType: string; finalUrl: string; status: number }> {
  const ctrl = new AbortController();
  const onParentAbort = () => ctrl.abort();
  parentSignal?.addEventListener('abort', onParentAbort);
  const timer = setTimeout(() => ctrl.abort(), Math.max(800, timeoutMs));

  try {
    const reqHeaders: Record<string, string> = { Range: 'bytes=0-16383', ...headers };
    const resp = await fetch(url, {
      method: 'GET',
      headers: reqHeaders,
      signal: ctrl.signal,
    });
    const contentType = resp.headers.get('content-type') || '';
    const finalUrl = resp.url || url;
    if (!resp.ok && resp.status !== 206) {
      return { headText: '', contentType, finalUrl, status: resp.status };
    }
    // Se for stream contínuo grande sem m3u8, abortamos após ler o cabeçalho inicial
    const isHlsLikely =
      contentType.toLowerCase().includes('mpegurl') ||
      contentType.toLowerCase().includes('m3u') ||
      finalUrl.toLowerCase().includes('.m3u8');

    if (!isHlsLikely) {
      ctrl.abort();
      return { headText: 'BINARY_MEDIA_OK', contentType, finalUrl, status: resp.status };
    }

    const text = await resp.text();
    return { headText: text.slice(0, 32768), contentType, finalUrl, status: resp.status };
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

export async function testSingleStream(
  channel: Channel,
  signal?: AbortSignal
): Promise<{ status: StreamStatus; latencyMs: number | null }> {
  if (!isSupportedStreamUrl(channel.url)) {
    return { status: 'inválido', latencyMs: null };
  }

  const start = Date.now();
  const deadline = start + TEST_TIMEOUT_MS + 5000;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) return { status: 'offline', latencyMs: null };
    const rem = deadline - Date.now();
    if (rem <= 600) return { status: 'offline', latencyMs: null };

    try {
      const probe = await fetchStreamProbe(
        channel.url,
        channel.httpHeaders || {},
        Math.min(TEST_TIMEOUT_MS, rem),
        signal
      );

      if (probe.status === 429 || probe.status === 503) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 900));
          continue;
        }
        return { status: 'offline', latencyMs: null };
      }

      if (probe.status < 200 || (probe.status >= 300 && probe.status !== 206)) {
        return { status: 'offline', latencyMs: null };
      }

      if (!isSupportedStreamUrl(probe.finalUrl)) {
        return { status: 'inválido', latencyMs: null };
      }

      if (looksLikeHtml(probe.headText, probe.contentType)) {
        return { status: 'offline', latencyMs: null };
      }

      const isHls =
        probe.headText.trimStart().startsWith('#EXTM3U') ||
        probe.contentType.toLowerCase().includes('mpegurl') ||
        probe.finalUrl.toLowerCase().endsWith('.m3u8');

      if (!isHls) {
        return { status: 'online', latencyMs: Math.max(12, Date.now() - start) };
      }

      // Valida o 1º segmento / variante da playlist HLS (igual à v2 Python)
      let segUrl = hlsFirstSegment(probe.headText, probe.finalUrl);
      let depth = 0;
      while (segUrl && depth < 3) {
        const segRem = deadline - Date.now();
        if (segRem <= 500) return { status: 'offline', latencyMs: null };
        const segProbe = await fetchStreamProbe(
          segUrl,
          channel.httpHeaders || {},
          Math.min(TEST_TIMEOUT_MS, segRem),
          signal
        );
        if (segProbe.status < 200 || (segProbe.status >= 300 && segProbe.status !== 206)) {
          return { status: 'offline', latencyMs: null };
        }
        if (looksLikeHtml(segProbe.headText, segProbe.contentType)) {
          return { status: 'offline', latencyMs: null };
        }
        if (segProbe.headText.trimStart().startsWith('#EXTM3U')) {
          const nextUrl = hlsFirstSegment(segProbe.headText, segProbe.finalUrl);
          if (!nextUrl || nextUrl === segUrl) return { status: 'offline', latencyMs: null };
          segUrl = nextUrl;
          depth += 1;
          continue;
        }
        return { status: 'online', latencyMs: Math.max(15, Date.now() - start) };
      }
      return { status: 'offline', latencyMs: null };
    } catch {
      return { status: 'offline', latencyMs: null };
    }
  }
  return { status: 'offline', latencyMs: null };
}

// Pool paralelo com limite de 2 conexões simultâneas por host + suporte a Cancelar
export async function runParallelStreamTests<T extends Channel>(
  items: T[],
  signal: AbortSignal,
  onItemDone: (item: T, status: StreamStatus, latencyMs: number | null, doneCount: number) => void
): Promise<void> {
  const hostCounts = new Map<string, number>();
  const hostWaiters = new Map<string, Array<() => void>>();

  const acquireHost = async (host: string) => {
    const cur = hostCounts.get(host) || 0;
    if (cur < TEST_MAX_PER_HOST) {
      hostCounts.set(host, cur + 1);
      return;
    }
    await new Promise<void>((resolve) => {
      const q = hostWaiters.get(host) || [];
      q.push(resolve);
      hostWaiters.set(host, q);
    });
    hostCounts.set(host, (hostCounts.get(host) || 0) + 1);
  };

  const releaseHost = (host: string) => {
    const cur = Math.max(0, (hostCounts.get(host) || 1) - 1);
    hostCounts.set(host, cur);
    const q = hostWaiters.get(host);
    if (q && q.length > 0) {
      const next = q.shift()!;
      next();
    }
  };

  let cursor = 0;
  let done = 0;

  const worker = async () => {
    while (!signal.aborted) {
      const idx = cursor++;
      if (idx >= items.length) break;
      const item = items[idx];
      const host = getHostname(item.url) || 'default';
      await acquireHost(host);
      try {
        if (signal.aborted) break;
        const res = await testSingleStream(item, signal);
        if (!signal.aborted) {
          done += 1;
          onItemDone(item, res.status, res.latencyMs, done);
        }
      } finally {
        releaseHost(host);
      }
    }
  };

  const workers = Array.from({ length: Math.min(TEST_WORKERS, items.length) }, () => worker());
  await Promise.all(workers);
}

// Similaridade de strings (equivalente ao difflib.SequenceMatcher para nomes de canais)
export function stringSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;

  const bigrams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) || 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigrams.get(bg) || 0;
    if (count > 0) {
      bigrams.set(bg, count - 1);
      intersection++;
    }
  }
  return (2 * intersection) / (a.length + b.length - 2);
}

function pickBestCandidate(candidates: Channel[], originalName: string): Channel {
  const orig = normalizeChannelNameKeepTv(originalName);
  return [...candidates].sort((a, b) => {
    const simA = stringSimilarity(orig, normalizeChannelNameKeepTv(a.name));
    const simB = stringSimilarity(orig, normalizeChannelNameKeepTv(b.name));
    if (Math.abs(simA - simB) > 0.01) return simB - simA;
    const latA = a.latencyMs ?? 1e9;
    const latB = b.latencyMs ?? 1e9;
    return latA - latB;
  })[0];
}

export function findReplacementsForList(
  myChannels: MyChannel[],
  onlinePool: Channel[]
): { updated: MyChannel[]; found: number; fuzzy: number } {
  const index = new Map<string, Channel[]>();
  for (const c of onlinePool) {
    const key = normalizeChannelName(c.name);
    if (key) {
      const arr = index.get(key) || [];
      arr.push(c);
      index.set(key, arr);
    }
  }
  const keys = Array.from(index.keys());
  let found = 0;
  let fuzzy = 0;

  const updated = myChannels.map((c) => {
    if (c.status === 'online') return c;
    const target = normalizeChannelName(c.name);
    let candidate: Channel | null = null;
    let isFuzzy = false;

    if (target && index.has(target)) {
      candidate = pickBestCandidate(index.get(target)!, c.name);
    } else if (target) {
      let bestKey = '';
      let bestScore = 0;
      for (const k of keys) {
        const sc = stringSimilarity(target, k);
        if (sc > bestScore) {
          bestScore = sc;
          bestKey = k;
        }
      }
      if (bestScore >= 0.72 && bestKey) {
        candidate = pickBestCandidate(index.get(bestKey)!, c.name);
        isFuzzy = true;
      }
    }

    if (candidate && candidate.url !== c.url) {
      found += 1;
      if (isFuzzy) fuzzy += 1;
      return {
        ...c,
        replacementUrl: candidate.url,
        replacementName: candidate.name,
        replacementStatus: (isFuzzy ? 'substituído (revisar)' : 'substituído') as ReplacementStatus,
      };
    }

    return {
      ...c,
      replacementUrl: null,
      replacementName: null,
      replacementStatus: 'sem substituto' as ReplacementStatus,
    };
  });

  return { updated, found, fuzzy };
}

export function dedupChannels(channels: Channel[]): Channel[] {
  const rank = (c: Channel) => {
    const on = c.status === 'online' ? 0 : 1;
    const lat = c.latencyMs ?? 1e9;
    return [on, lat] as const;
  };

  const bestByKey = new Map<string, Channel>();
  const order: string[] = [];

  for (const c of channels) {
    const key = normalizeChannelName(c.name) || c.url;
    const cur = bestByKey.get(key);
    if (!cur) {
      bestByKey.set(key, c);
      order.push(key);
    } else {
      const [rOn, rLat] = rank(c);
      const [cOn, cLat] = rank(cur);
      if (rOn < cOn || (rOn === cOn && rLat < cLat)) {
        bestByKey.set(key, c);
      }
    }
  }

  const seenUrls = new Set<string>();
  const out: Channel[] = [];
  for (const key of order) {
    const c = bestByKey.get(key)!;
    if (seenUrls.has(c.url)) continue;
    seenUrls.add(c.url);
    out.push(c);
  }
  return out;
}

function escapeM3uAttr(val: string): string {
  return (val || '').replace(/"/g, "'");
}

export function buildM3uContent(channels: Channel[], includeEpg: boolean): string {
  const lines: string[] = [];
  if (includeEpg) {
    lines.push(`#EXTM3U x-tvg-url="${escapeM3uAttr(EPG_BR_URL)}"`);
  } else {
    lines.push('#EXTM3U');
  }

  for (const c of channels) {
    const attrs: string[] = [];
    if (c.tvgId) attrs.push(`tvg-id="${escapeM3uAttr(c.tvgId)}"`);
    if (c.logo) attrs.push(`tvg-logo="${escapeM3uAttr(c.logo)}"`);
    if (c.group) attrs.push(`group-title="${escapeM3uAttr(c.group)}"`);
    const attrStr = attrs.length ? ' ' + attrs.join(' ') : '';
    lines.push(`#EXTINF:-1${attrStr},${c.name || '(sem nome)'}`);
    for (const directive of c.extraLines || []) {
      lines.push(directive);
    }
    lines.push(c.url);
  }
  return lines.join('\n') + '\n';
}

export function buildCsvReport(channels: Channel[]): string {
  const csvSafe = (v: string) => (/^[=+@]/.test(v) ? `'${v}` : v).replace(/;/g, ',');
  const rows = [
    ['Canal', 'Categoria', 'Status', 'Ping (ms)', 'Grupo original', 'Servidor', 'Fonte', 'tvg-id', 'Link'].join(';'),
  ];
  for (const c of channels) {
    rows.push(
      [
        csvSafe(c.name),
        csvSafe(classifyChannel(c.name, c.group, c.tvgId)),
        c.status,
        c.latencyMs !== null ? String(c.latencyMs) : '',
        csvSafe(c.group),
        csvSafe(getHostname(c.url)),
        csvSafe(c.source),
        csvSafe(c.tvgId),
        csvSafe(c.url),
      ].join(';')
    );
  }
  return '\uFEFF' + rows.join('\n');
}
