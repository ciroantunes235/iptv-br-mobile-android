import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  FlatList,
  ScrollView,
  Modal,
  Alert,
  Platform,
  Image,
  SafeAreaView,
  StatusBar as RNStatusBar,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Channel,
  MyChannel,
  SOURCES,
  classifyChannel,
  parseM3u,
  fetchM3uList,
  runParallelStreamTests,
  findReplacementsForList,
  dedupChannels,
  buildM3uContent,
  buildCsvReport,
} from './src/iptvCore';
import { LivePlayer } from './src/LivePlayer';
import { pickM3uFileFromDevice, saveAndShareTextFile } from './src/fileHelpers';

const STORAGE_CHANNELS = '@iptv_br_v2_channels';
const STORAGE_FAVORITES = '@iptv_br_v2_favorites';
const STORAGE_SELECTED = '@iptv_br_v2_selected';
const STORAGE_SOURCES = '@iptv_br_v2_sources';

const AVATAR_COLORS = ['#1D4ED8', '#DC2626', '#059669', '#7C3AED', '#D97706', '#0284C7', '#BE185D'];

function getAvatarColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function getInitials(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9À-ÿ ]/g, '').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TV';
  if (parts.length === 1) return parts[0].slice(0, 4).toUpperCase();
  if (parts[0].toUpperCase() === 'TV' && parts[1]) return parts[1].slice(0, 4).toUpperCase();
  return (parts[0].slice(0, 2) + parts[1].slice(0, 2)).toUpperCase();
}

export default function App() {
  const [activeTab, setActiveTab] = useState<0 | 1 | 2 | 3>(0);

  const [isHydrated, setIsHydrated] = useState(false);

  // Serializa gravações e exclusões para uma gravação antiga não restaurar a lista.
  const mainStorageQueue = useRef<Promise<void>>(Promise.resolve());
  const persistMain = (operation: () => Promise<void>) => {
    const next = mainStorageQueue.current.catch(() => {}).then(operation);
    mainStorageQueue.current = next;
    return next;
  };

  // Base principal
  const [channels, setChannels] = useState<Channel[]>([]);
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(new Set());
  const [favorites, setFavorites] = useState<Channel[]>([]);
  const [enabledSources, setEnabledSources] = useState<Record<string, boolean>>({
    'iptv-org (Brasil)': true,
    'iptv-org (Categorizada)': true,
    'iptv-com (Brasil, PT-BR)': false,
    'Free-TV (Brasil)': true,
  });

  // Player e filtros da Aba 1
  const [playingChannel, setPlayingChannel] = useState<Channel | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<string>('all');

  // Estado de download e testes (Aba 1)
  const [isUpdatingSources, setIsUpdatingSources] = useState(false);
  const [isTestingMain, setIsTestingMain] = useState(false);
  const [testProgress, setTestProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const mainTestAbort = useRef<AbortController | null>(null);

  // Aba 2: Favoritos & Importador externo
  const [favMode, setFavMode] = useState<'saved' | 'import'>('saved');
  const [favSearch, setFavSearch] = useState('');
  const [favSelectedUrls, setFavSelectedUrls] = useState<Set<string>>(new Set());
  const [importUrlInput, setImportUrlInput] = useState('');
  const [importedPreview, setImportedPreview] = useState<Channel[]>([]);
  const [importSelectedUrls, setImportSelectedUrls] = useState<Set<string>>(new Set());
  const [isTestingImport, setIsTestingImport] = useState(false);
  const importTestAbort = useRef<AbortController | null>(null);

  // Aba 3: Corrigir Minha Lista M3U
  const [myListName, setMyListName] = useState<string>('Nenhuma lista carregada');
  const [myChannels, setMyChannels] = useState<MyChannel[]>([]);
  const [isTestingMyList, setIsTestingMyList] = useState(false);
  const [myTestProgress, setMyTestProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const myTestAbort = useRef<AbortController | null>(null);
  const [manualFixTarget, setManualFixTarget] = useState<MyChannel | null>(null);
  const [manualCustomUrl, setManualCustomUrl] = useState('');
  const [manualSearchOnline, setManualSearchOnline] = useState('');

  // Aba 4: Opções de Exportação M3U
  const [exportScope, setExportScope] = useState<'selected' | 'visible'>('selected');
  const [exportOnlyOnline, setExportOnlyOnline] = useState<boolean>(false);
  const [exportDedup, setExportDedup] = useState<boolean>(true);
  const [exportIncludeEpg, setExportIncludeEpg] = useState<boolean>(true);

  // Toast de feedback
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 2800);
  };

  // Carrega apenas o estado salvo; buscas são iniciadas pelo usuário.
  useEffect(() => {
    (async () => {
      try {
        const [rawCh, rawFav, rawSel, rawSrc] = await Promise.all([
          AsyncStorage.getItem(STORAGE_CHANNELS),
          AsyncStorage.getItem(STORAGE_FAVORITES),
          AsyncStorage.getItem(STORAGE_SELECTED),
          AsyncStorage.getItem(STORAGE_SOURCES),
        ]);

        if (rawFav) setFavorites(JSON.parse(rawFav));
        if (rawSel) setSelectedUrls(new Set(JSON.parse(rawSel)));
        const loadedSources = rawSrc
          ? JSON.parse(rawSrc)
          : {
              'iptv-org (Brasil)': true,
              'iptv-org (Categorizada)': true,
              'iptv-com (Brasil, PT-BR)': false,
              'Free-TV (Brasil)': true,
            };
        if (rawSrc) setEnabledSources(loadedSources);

        if (rawCh) {
          const parsed: Channel[] = JSON.parse(rawCh);
          setChannels(parsed);

        }
        // Sem lista salva, permanece vazio até tocar em Buscar nova lista.
      } catch {
        // fallback silencioso
      } finally {
        setIsHydrated(true);
      }
    })();
  }, []);

  // Salva persistência automática
  useEffect(() => {
    if (isHydrated) {
      persistMain(() => channels.length > 0
        ? AsyncStorage.setItem(STORAGE_CHANNELS, JSON.stringify(channels))
        : AsyncStorage.removeItem(STORAGE_CHANNELS)).catch(() => {});
    }
  }, [channels, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    AsyncStorage.setItem(STORAGE_FAVORITES, JSON.stringify(favorites)).catch(() => {});
  }, [favorites, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    persistMain(() => selectedUrls.size > 0
      ? AsyncStorage.setItem(STORAGE_SELECTED, JSON.stringify(Array.from(selectedUrls)))
      : AsyncStorage.removeItem(STORAGE_SELECTED)).catch(() => {});
  }, [selectedUrls, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;
    AsyncStorage.setItem(STORAGE_SOURCES, JSON.stringify(enabledSources)).catch(() => {});
  }, [enabledSources, isHydrated]);

  // Atualiza fontes públicas (igual ao db_sync_source da v2)
  const handleUpdateSources = async (
    customSources?: Record<string, boolean>,
    currentChannels?: Channel[]
  ) => {
    const srcMap = customSources || enabledSources;
    const activeNames = Object.keys(SOURCES).filter((k) => srcMap[k]);
    if (activeNames.length === 0) {
      showToast('Ative pelo menos uma fonte pública para atualizar.');
      return;
    }

    setIsUpdatingSources(true);
    showToast(`Baixando ${activeNames.length} fonte(s) pública(s)...`);

    const baseList = currentChannels ?? channels;
    const prevByUrl = new Map<string, Channel>();
    for (const c of baseList) prevByUrl.set(c.url, c);

    // Mantém canais de fontes que não estão sendo atualizadas agora
    const keptOtherSources = baseList.filter((c) => !activeNames.includes(c.source));
    const newlyFetched: Channel[] = [];
    let okSources = 0;

    for (const sourceName of activeNames) {
      try {
        const text = await fetchM3uList(SOURCES[sourceName]);
        const parsed = parseM3u(text, sourceName);
        for (const ch of parsed) {
          const old = prevByUrl.get(ch.url);
          if (old) {
            ch.status = old.status;
            ch.latencyMs = old.latencyMs;
          }
          newlyFetched.push(ch);
        }
        okSources += 1;
      } catch {
        // Continua as demais fontes se uma falhar
      }
    }

    // Deduplica URL exata entre fontes mantendo status
    const mergedMap = new Map<string, Channel>();
    for (const c of [...keptOtherSources, ...newlyFetched]) {
      if (!mergedMap.has(c.url)) mergedMap.set(c.url, c);
    }

    const finalChannels = Array.from(mergedMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'pt-BR')
    );

    setChannels(finalChannels);
    setIsUpdatingSources(false);
    showToast(
      okSources > 0
        ? `${finalChannels.length} canais sincronizados de ${okSources} fonte(s)!`
        : 'Falha ao baixar fontes (verifique a conexão).'
    );
  };

  const handleClearMainList = () => {
    Alert.alert('Apagar lista principal?',
      'Os canais baixados e as marcações serão apagados. Seus favoritos serão mantidos. A lista também será removida do armazenamento do aplicativo. Depois, toque em Buscar nova lista.',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Apagar lista', style: 'destructive', onPress: async () => {
          mainTestAbort.current?.abort();
          setChannels([]);
          setSelectedUrls(new Set());
          setPlayingChannel(null);
          setSearchQuery('');
          setActiveFilter('all');
          setTestProgress({ done: 0, total: 0 });
          try {
            await persistMain(() => AsyncStorage.multiRemove([STORAGE_CHANNELS, STORAGE_SELECTED]));
            showToast('Lista removida da memória e do armazenamento. Toque em Buscar nova lista.');
          } catch {
            Alert.alert('Falha ao apagar do armazenamento', 'A lista foi limpa da tela, mas não foi possível confirmar a exclusão no aparelho. Tente novamente antes de fechar o aplicativo.');
          }
        } },
      ]);
  };

  // Canais visíveis na Aba 1
  const visibleChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return channels.filter((c) => {
      if (q) {
        const hay = `${c.name} ${c.group} ${c.source}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (activeFilter === 'online') return c.status === 'online';
      if (activeFilter === 'offline') return c.status === 'offline';
      if (activeFilter === 'selected') return selectedUrls.has(c.url);
      if (activeFilter !== 'all') {
        const cat = classifyChannel(c.name, c.group, c.tvgId);
        return cat === activeFilter || c.group === activeFilter;
      }
      return true;
    });
  }, [channels, searchQuery, activeFilter, selectedUrls]);

  const onlineCount = useMemo(
    () => channels.filter((c) => c.status === 'online').length,
    [channels]
  );

  const favUrlSet = useMemo(() => new Set(favorites.map((f) => f.url)), [favorites]);

  // Marcar / Desmarcar canal individual
  const toggleSelectChannel = (url: string) => {
    setSelectedUrls((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  };

  // Marcar todos os visíveis ou limpar seleção
  const selectAllVisible = (mark: boolean) => {
    if (!mark) {
      setSelectedUrls(new Set());
      showToast('Seleção limpa.');
      return;
    }
    setSelectedUrls((prev) => {
      const next = new Set(prev);
      for (const c of visibleChannels) next.add(c.url);
      return next;
    });
    showToast(`${visibleChannels.length} canais visíveis marcados com ✓!`);
  };

  // Alternar favorito ★
  const toggleFavorite = (ch: Channel) => {
    setFavorites((prev) => {
      const exists = prev.some((f) => f.url === ch.url);
      if (exists) {
        showToast(`Removido dos favoritos: ${ch.name}`);
        return prev.filter((f) => f.url !== ch.url);
      }
      showToast(`Salvo nos favoritos: ${ch.name}`);
      return [...prev, ch];
    });
  };

  // Testar canais visíveis em paralelo (com botão Cancelar)
  const handleToggleTestMain = async () => {
    if (isTestingMain) {
      mainTestAbort.current?.abort();
      setIsTestingMain(false);
      showToast('Teste cancelado.');
      return;
    }

    const targets = visibleChannels.length > 0 ? visibleChannels : channels;
    if (targets.length === 0) {
      showToast('Nenhum canal para testar. Atualize as fontes primeiro.');
      return;
    }

    const ctrl = new AbortController();
    mainTestAbort.current = ctrl;
    setIsTestingMain(true);
    setTestProgress({ done: 0, total: targets.length });

    const updates = new Map<string, { status: Channel['status']; latencyMs: number | null }>();
    let lastFlush = Date.now();

    const flushUpdates = () => {
      if (updates.size === 0) return;
      const snap = new Map(updates);
      updates.clear();
      setChannels((prev) =>
        prev.map((c) => {
          const u = snap.get(c.url);
          return u ? { ...c, status: u.status, latencyMs: u.latencyMs } : c;
        })
      );
      setFavorites((prev) =>
        prev.map((f) => {
          const u = snap.get(f.url);
          return u ? { ...f, status: u.status, latencyMs: u.latencyMs } : f;
        })
      );
    };

    await runParallelStreamTests(targets, ctrl.signal, (item, status, latencyMs, doneCount) => {
      updates.set(item.url, { status, latencyMs });
      setTestProgress({ done: doneCount, total: targets.length });
      if (Date.now() - lastFlush > 350) {
        lastFlush = Date.now();
        flushUpdates();
      }
    });

    flushUpdates();
    setIsTestingMain(false);
    if (!ctrl.signal.aborted) {
      showToast('Teste de canais concluído!');
    }
  };

  // ---------------- ABA 2: IMPORTADOR & FAVORITOS ----------------

  const handleImportFromUrl = async () => {
    const u = importUrlInput.trim();
    if (!u.startsWith('http://') && !u.startsWith('https://')) {
      showToast('Digite uma URL válida começando com http:// ou https://');
      return;
    }
    try {
      showToast('Baixando lista externa...');
      const txt = await fetchM3uList(u);
      const parsed = parseM3u(txt, 'Importada (URL)');
      setImportedPreview(parsed);
      setImportSelectedUrls(new Set(parsed.map((c) => c.url)));
      showToast(`${parsed.length} canais encontrados na lista!`);
    } catch (e: any) {
      showToast(`Erro ao baixar URL: ${e?.message || 'falha'}`);
    }
  };

  const handleImportFromFile = async () => {
    const picked = await pickM3uFileFromDevice();
    if (!picked) return;
    const parsed = parseM3u(picked.content, picked.name);
    if (parsed.length === 0) {
      showToast('Nenhum canal M3U válido encontrado nesse arquivo.');
      return;
    }
    setImportedPreview(parsed);
    setImportSelectedUrls(new Set(parsed.map((c) => c.url)));
    showToast(`${parsed.length} canais lidos de ${picked.name}!`);
  };

  const handleTestImported = async () => {
    if (isTestingImport) {
      importTestAbort.current?.abort();
      setIsTestingImport(false);
      return;
    }
    if (importedPreview.length === 0) return;
    const ctrl = new AbortController();
    importTestAbort.current = ctrl;
    setIsTestingImport(true);
    await runParallelStreamTests(importedPreview, ctrl.signal, (item, status, latencyMs) => {
      setImportedPreview((prev) =>
        prev.map((c) => (c.url === item.url ? { ...c, status, latencyMs } : c))
      );
    });
    setIsTestingImport(false);
    showToast('Teste da lista importada concluído!');
  };

  const saveImportedToFavorites = () => {
    const chosen = importedPreview.filter((c) => importSelectedUrls.has(c.url));
    if (chosen.length === 0) {
      showToast('Marque ao menos 1 canal com ✓.');
      return;
    }
    setFavorites((prev) => {
      const map = new Map(prev.map((f) => [f.url, f]));
      for (const c of chosen) map.set(c.url, c);
      return Array.from(map.values());
    });
    setFavMode('saved');
    showToast(`${chosen.length} canal(is) salvos nos Favoritos!`);
  };

  const sendSelectedFavoritesToMyList = () => {
    const chosen = favorites.filter((f) => favSelectedUrls.has(f.url));
    if (chosen.length === 0) {
      showToast('Marque os favoritos com ✓ primeiro.');
      return;
    }
    setMyChannels((prev) => {
      const existing = new Set(prev.map((c) => c.url));
      const added: MyChannel[] = [];
      for (const f of chosen) {
        if (!existing.has(f.url)) {
          added.push({
            ...f,
            replacementUrl: null,
            replacementName: null,
            replacementStatus: 'não buscado',
          });
        }
      }
      showToast(`${added.length} favorito(s) incluído(s) em "Corrigir M3U"!`);
      return [...prev, ...added];
    });
    setActiveTab(2);
  };

  // ---------------- ABA 3: CORRIGIR MINHA LISTA M3U ----------------

  const handleLoadPersonalM3u = async () => {
    const picked = await pickM3uFileFromDevice();
    if (!picked) return;
    const parsed = parseM3u(picked.content, 'minha lista');
    if (parsed.length === 0) {
      showToast('Arquivo não contém canais M3U válidos.');
      return;
    }
    setMyListName(picked.name);
    setMyChannels(
      parsed.map((c) => ({
        ...c,
        replacementUrl: null,
        replacementName: null,
        replacementStatus: 'não buscado',
      }))
    );
    showToast(`${parsed.length} canais carregados de ${picked.name}`);
  };

  const handleTestMyList = async () => {
    if (isTestingMyList) {
      myTestAbort.current?.abort();
      setIsTestingMyList(false);
      showToast('Teste cancelado.');
      return;
    }
    if (myChannels.length === 0) {
      showToast('Carregue um arquivo .M3U primeiro.');
      return;
    }
    const ctrl = new AbortController();
    myTestAbort.current = ctrl;
    setIsTestingMyList(true);
    setMyTestProgress({ done: 0, total: myChannels.length });

    await runParallelStreamTests(myChannels, ctrl.signal, (item, status, latencyMs, done) => {
      setMyTestProgress({ done, total: myChannels.length });
      setMyChannels((prev) =>
        prev.map((c) => (c.url === item.url ? { ...c, status, latencyMs } : c))
      );
    });
    setIsTestingMyList(false);
    if (!ctrl.signal.aborted) {
      showToast('Sua lista foi testada! Toque em "Buscar substitutos".');
    }
  };

  const handleFindReplacements = () => {
    if (myChannels.length === 0) {
      showToast('Carregue sua lista M3U primeiro.');
      return;
    }
    const onlinePool = channels.filter((c) => c.status === 'online');
    const pool = onlinePool.length > 0 ? onlinePool : channels;
    if (pool.length === 0) {
      showToast('Baixe as fontes na aba Fontes primeiro.');
      return;
    }
    const { updated, found, fuzzy } = findReplacementsForList(myChannels, pool);
    setMyChannels(updated);
    showToast(
      fuzzy > 0
        ? `${found} substituto(s) achados (${fuzzy} marcados "revisar").`
        : `${found} substituto(s) online encontrados!`
    );
  };

  const handleSaveCorrectedM3u = async () => {
    if (myChannels.length === 0) {
      showToast('Sua lista pessoal está vazia.');
      return;
    }
    const knownByUrl = new Map(channels.map((c) => [c.url, c]));
    const finalList: Channel[] = myChannels.map((c) => {
      if (c.replacementUrl) {
        const ref = knownByUrl.get(c.replacementUrl);
        return {
          ...c,
          url: c.replacementUrl,
          extraLines: ref ? [...ref.extraLines] : [],
          httpHeaders: ref ? { ...ref.httpHeaders } : {},
        };
      }
      return c;
    });
    const m3uText = buildM3uContent(finalList, exportIncludeEpg);
    const outName = myListName.endsWith('.m3u') || myListName.endsWith('.m3u8')
      ? myListName.replace(/\.(m3u8?)$/i, '_corrigida.m3u')
      : 'minha_lista_corrigida.m3u';
    const msg = await saveAndShareTextFile(outName, m3uText);
    showToast(msg);
  };

  // ---------------- ABA 4: EXPORTAR M3U PRINCIPAL ----------------

  const selectedList = useMemo(
    () => channels.filter((c) => selectedUrls.has(c.url)),
    [channels, selectedUrls]
  );

  const getExportFilteredChannels = (): Channel[] => {
    let list = exportScope === 'selected' ? selectedList : visibleChannels;
    if (exportOnlyOnline) {
      list = list.filter((c) => c.status === 'online');
    }
    if (exportDedup) {
      list = dedupChannels(list);
    }
    return list;
  };

  const handleExportMainM3u = async () => {
    if (exportScope === 'selected' && selectedList.length === 0) {
      showToast('Marque canais com ✓ na aba Canais ou mude o escopo para "Todos visíveis".');
      return;
    }
    const finalChannels = getExportFilteredChannels();
    if (finalChannels.length === 0) {
      showToast('Nenhum canal restou com esses filtros (desmarque "Somente Online" ou teste antes).');
      return;
    }
    const content = buildM3uContent(finalChannels, exportIncludeEpg);
    const msg = await saveAndShareTextFile('iptv_br_selecionados.m3u', content);
    showToast(`${finalChannels.length} canais exportados! (${msg})`);
  };

  const handleExportCsvReport = async () => {
    const finalChannels = getExportFilteredChannels();
    if (finalChannels.length === 0) {
      showToast('Nenhum canal no escopo atual para gerar planilha.');
      return;
    }
    const csv = buildCsvReport(finalChannels);
    const msg = await saveAndShareTextFile('iptv_br_relatorio.csv', csv, 'text/csv');
    showToast(msg);
  };

  // ---------------- RENDERIZADORES ----------------

  const filterChips = [
    { key: 'all', label: `Todos (${channels.length})` },
    { key: 'online', label: `Online (${onlineCount})` },
    { key: 'selected', label: `Marcados ✓ (${selectedUrls.size})` },
    { key: 'Variedades', label: 'Variedades' },
    { key: 'Notícias', label: 'Notícias' },
    { key: 'Educação / Cultura', label: 'Educação / Cultura' },
    { key: 'Pública / Governo', label: 'Pública / Gov' },
    { key: 'Esportes', label: 'Esportes' },
  ];

  const renderChannelItem = ({ item }: { item: Channel }) => {
    const isChecked = selectedUrls.has(item.url);
    const isPlayingNow = playingChannel?.url === item.url;
    const isFav = favUrlSet.has(item.url);

    const badgeStyle =
      item.status === 'online'
        ? styles.pingOnline
        : item.status === 'offline'
        ? styles.pingOffline
        : item.status === 'inválido'
        ? styles.pingInvalid
        : styles.pingUntested;

    const badgeTextColor =
      item.status === 'online'
        ? '#22C55E'
        : item.status === 'offline'
        ? '#EF4444'
        : item.status === 'inválido'
        ? '#F59E0B'
        : '#A3A3B5';

    return (
      <TouchableOpacity
        style={[styles.chCard, isPlayingNow && styles.chCardActive]}
        activeOpacity={0.82}
        onPress={() => setPlayingChannel(item)}
      >
        {/* Checkbox ✓ */}
        <TouchableOpacity
          style={[styles.checkbox, isChecked && styles.checkboxChecked]}
          onPress={() => toggleSelectChannel(item.url)}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          {isChecked ? <Text style={styles.checkMark}>✓</Text> : null}
        </TouchableOpacity>

        {/* Logo ou Avatar colorido */}
        {item.logo ? (
          <Image
            source={{ uri: item.logo }}
            style={styles.logoImg}
          />
        ) : (
          <View style={[styles.avatarBox, { backgroundColor: getAvatarColor(item.name) }]}>
            <Text style={styles.avatarText}>{getInitials(item.name)}</Text>
          </View>
        )}

        {/* Nome + Categoria */}
        <View style={styles.chMeta}>
          <View style={styles.chTitleRow}>
            <Text style={styles.chTitle} numberOfLines={1}>
              {item.name}
            </Text>
            {isPlayingNow ? (
              <View style={styles.nowTag}>
                <Text style={styles.nowTagTxt}>NO AR</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.chSub} numberOfLines={1}>
            {item.group || classifyChannel(item.name, item.group, item.tvgId)} • {item.source}
          </Text>
        </View>

        {/* Favorito ★ */}
        <TouchableOpacity
          onPress={() => toggleFavorite(item)}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={{ paddingHorizontal: 4 }}
        >
          <Text style={{ fontSize: 16, color: isFav ? '#F59E0B' : '#4A4A5A' }}>★</Text>
        </TouchableOpacity>

        {/* Tempo de resposta HTTP (não é ping de rede) */}
        <View style={styles.rightCol}>
          <View style={[styles.pingPill, badgeStyle]}>
            <Text style={[styles.pingTxt, { color: badgeTextColor }]}>
              {item.status === 'online' && item.latencyMs
                ? `HTTP ${item.latencyMs} ms`
                : item.status === 'não testado'
                ? 'testar'
                : item.status}
            </Text>
          </View>
          <Text style={styles.statusMicro}>{item.status.toUpperCase()}</Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" backgroundColor="#0D0D10" />

      <View style={styles.container}>
        {/* ===================== ABA 0: CANAIS & MINI PLAYER ===================== */}
        {activeTab === 0 && (
          <View style={styles.screenPad}>
            {/* Header Netflix */}
            <View style={styles.headerRow}>
              <View style={styles.brandRow}>
                <View style={styles.logoB}>
                  <Text style={styles.logoBTxt}>B</Text>
                </View>
                <View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={styles.appTitle}>IPTV BR</Text>
                    <View style={styles.mgrBadge}>
                      <Text style={styles.mgrBadgeTxt}>MANAGER</Text>
                    </View>
                  </View>
                  <Text style={styles.appSub}>
                    {isUpdatingSources
                      ? 'Sincronizando listas públicas...'
                      : `${channels.length} canais abertos • ${onlineCount} online`}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                style={[styles.redBtn, isTestingMain && styles.cancelBtn]}
                onPress={handleToggleTestMain}
              >
                <Text style={[styles.redBtnTxt, isTestingMain && { color: '#F59E0B' }]}>
                  {isTestingMain
                    ? `Cancelar (${testProgress.done}/${testProgress.total})`
                    : '⚡ Testar lista'}
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[styles.redBtn, { alignSelf: 'flex-start', marginBottom: 10 }]}
              disabled={!isHydrated || isUpdatingSources || isTestingMain}
              onPress={() => handleUpdateSources()}
            >
              <Text style={styles.redBtnTxt}>
                {isUpdatingSources ? 'Buscando lista...' : '↻ Buscar nova lista'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.miniActionBtn, { alignSelf: 'flex-end', marginBottom: 10 }]}
              disabled={!isHydrated || isUpdatingSources || isTestingMain || channels.length === 0}
              onPress={handleClearMainList}
            >
              <Text style={[styles.miniActionTxt, { color: '#EF4444' }]}>Apagar lista principal</Text>
            </TouchableOpacity>

            {/* Player Ao Vivo */}
            <LivePlayer key={playingChannel?.url ?? 'empty'} channel={playingChannel} onNotify={showToast}
              onPlaying={(url) => {
                const markOnline = (c: Channel) => c.url === url ? { ...c, status: 'online' as const } : c;
                setChannels((prev) => prev.map(markOnline));
                setFavorites((prev) => prev.map(markOnline));
                setPlayingChannel((prev) => prev ? markOnline(prev) : prev);
              }} />

            {/* Busca */}
            <View style={styles.searchBox}>
              <Text style={{ color: '#6E6E82', fontSize: 13 }}>🔍</Text>
              <TextInput
                style={styles.searchInput}
                placeholder="Buscar canal aberto, estado ou categoria..."
                placeholderTextColor="#6E6E82"
                value={searchQuery}
                onChangeText={setSearchQuery}
              />
              {searchQuery ? (
                <TouchableOpacity onPress={() => setSearchQuery('')}>
                  <Text style={{ color: '#A3A3B5', fontWeight: '700' }}>✕</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {/* Chips de filtro */}
            <View style={{ height: 34, marginVertical: 8 }}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {filterChips.map((chip) => {
                  const act = activeFilter === chip.key;
                  return (
                    <TouchableOpacity
                      key={chip.key}
                      style={[styles.chip, act && styles.chipActive]}
                      onPress={() => setActiveFilter(chip.key)}
                    >
                      <Text style={[styles.chipTxt, act && styles.chipTxtActive]}>{chip.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            {/* Barra de seleção rápida (Marcar todos / Desmarcar / Exportar) */}
            <View style={styles.selStrip}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={styles.selCountTxt}>{selectedUrls.size} marcados</Text>
                <TouchableOpacity style={styles.miniActionBtn} onPress={() => selectAllVisible(true)}>
                  <Text style={styles.miniActionTxt}>Marcar todos</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.miniActionBtn} onPress={() => selectAllVisible(false)}>
                  <Text style={[styles.miniActionTxt, { color: '#A3A3B5' }]}>Desmarcar</Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                onPress={() => {
                  setExportScope(selectedUrls.size > 0 ? 'selected' : 'visible');
                  setActiveTab(3);
                }}
              >
                <Text style={styles.exportLinkTxt}>Exportar →</Text>
              </TouchableOpacity>
            </View>

            {/* Lista de Canais */}
            <FlatList
              data={visibleChannels}
              keyExtractor={(item) => item.url}
              renderItem={renderChannelItem}
              contentContainerStyle={{ paddingBottom: 16, gap: 8 }}
              initialNumToRender={16}
              maxToRenderPerBatch={20}
              ListEmptyComponent={
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyBoxTxt}>
                    {isUpdatingSources
                      ? 'Carregando canais abertos do Brasil...'
                      : 'Nenhum canal encontrado com este filtro.'}
                  </Text>
                </View>
              }
            />
          </View>
        )}

        {/* ===================== ABA 1: FAVORITOS & IMPORTADOR ===================== */}
        {activeTab === 1 && (
          <View style={styles.screenPad}>
            <View style={styles.headerRow}>
              <Text style={styles.pageHeading}>Meus Favoritos</Text>
              <TouchableOpacity
                style={styles.outlineRedBtn}
                onPress={() => setFavMode((m) => (m === 'saved' ? 'import' : 'saved'))}
              >
                <Text style={styles.outlineRedTxt}>
                  {favMode === 'saved' ? '+ Importar M3U' : '← Ver Salvos'}
                </Text>
              </TouchableOpacity>
            </View>

            {favMode === 'saved' ? (
              <>
                <View style={styles.searchBox}>
                  <Text style={{ color: '#6E6E82' }}>🔍</Text>
                  <TextInput
                    style={styles.searchInput}
                    placeholder="Filtrar canais favoritos..."
                    placeholderTextColor="#6E6E82"
                    value={favSearch}
                    onChangeText={setFavSearch}
                  />
                </View>

                <View style={[styles.selStrip, { marginTop: 10 }]}>
                  <TouchableOpacity
                    onPress={() => setFavSelectedUrls(new Set(favorites.map((f) => f.url)))}
                  >
                    <Text style={{ color: '#FFF', fontSize: 12, fontWeight: '600' }}>
                      Marcar todos ({favorites.length})
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setFavSelectedUrls(new Set())}>
                    <Text style={{ color: '#6E6E82', fontSize: 12 }}>Limpar seleção</Text>
                  </TouchableOpacity>
                </View>

                <FlatList
                  data={favorites.filter(
                    (f) => !favSearch.trim() || f.name.toLowerCase().includes(favSearch.toLowerCase())
                  )}
                  keyExtractor={(item) => item.url}
                  contentContainerStyle={{ gap: 8, paddingBottom: 14 }}
                  renderItem={({ item }) => {
                    const chk = favSelectedUrls.has(item.url);
                    return (
                      <TouchableOpacity
                        style={styles.chCard}
                        onPress={() => {
                          setFavSelectedUrls((prev) => {
                            const n = new Set(prev);
                            if (n.has(item.url)) n.delete(item.url);
                            else n.add(item.url);
                            return n;
                          });
                        }}
                      >
                        <View style={[styles.checkbox, chk && styles.checkboxChecked]}>
                          {chk ? <Text style={styles.checkMark}>✓</Text> : null}
                        </View>
                        <View style={[styles.avatarBox, { backgroundColor: getAvatarColor(item.name) }]}>
                          <Text style={styles.avatarText}>{getInitials(item.name)}</Text>
                        </View>
                        <View style={styles.chMeta}>
                          <Text style={styles.chTitle} numberOfLines={1}>{item.name}</Text>
                          <Text style={styles.chSub} numberOfLines={1}>{item.group || item.source}</Text>
                        </View>
                        <TouchableOpacity onPress={() => toggleFavorite(item)}>
                          <Text style={{ color: '#EF4444', fontSize: 12, fontWeight: '700' }}>Remover</Text>
                        </TouchableOpacity>
                      </TouchableOpacity>
                    );
                  }}
                  ListEmptyComponent={
                    <View style={styles.emptyBox}>
                      <Text style={styles.emptyBoxTxt}>
                        Toque na estrela ★ em qualquer canal da aba Canais ou clique em "+ Importar M3U" acima!
                      </Text>
                    </View>
                  }
                />

                <TouchableOpacity style={styles.ctaFullRed} onPress={sendSelectedFavoritesToMyList}>
                  <Text style={styles.ctaFullRedTxt}>
                    Enviar selecionados ({favSelectedUrls.size}) para Minha Lista
                  </Text>
                </TouchableOpacity>
              </>
            ) : (
              <View style={{ flex: 1, gap: 10 }}>
                <Text style={styles.appSub}>
                  Cole o link de uma lista .M3U pública ou abra um arquivo do seu celular:
                </Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput
                    style={[styles.searchBox, { flex: 1, color: '#FFF', paddingHorizontal: 12 }]}
                    placeholder="https://exemplo.com/lista.m3u8"
                    placeholderTextColor="#6E6E82"
                    value={importUrlInput}
                    onChangeText={setImportUrlInput}
                  />
                  <TouchableOpacity style={styles.redBtn} onPress={handleImportFromUrl}>
                    <Text style={styles.redBtnTxt}>Baixar</Text>
                  </TouchableOpacity>
                </View>

                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity style={[styles.ghostBtn, { flex: 1 }]} onPress={handleImportFromFile}>
                    <Text style={styles.ghostBtnTxt}>📂 Escolher arquivo .M3U</Text>
                  </TouchableOpacity>
                  {importedPreview.length > 0 && (
                    <TouchableOpacity style={[styles.ghostBtn, { flex: 1 }]} onPress={handleTestImported}>
                      <Text style={styles.ghostBtnTxt}>
                        {isTestingImport ? '✕ Cancelar teste' : '⚡ Testar importados'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                <FlatList
                  data={importedPreview}
                  keyExtractor={(item, i) => `${item.url}_${i}`}
                  contentContainerStyle={{ gap: 8, paddingBottom: 12 }}
                  renderItem={({ item }) => {
                    const chk = importSelectedUrls.has(item.url);
                    return (
                      <TouchableOpacity
                        style={styles.chCard}
                        onPress={() => {
                          setImportSelectedUrls((prev) => {
                            const n = new Set(prev);
                            if (n.has(item.url)) n.delete(item.url);
                            else n.add(item.url);
                            return n;
                          });
                        }}
                      >
                        <View style={[styles.checkbox, chk && styles.checkboxChecked]}>
                          {chk ? <Text style={styles.checkMark}>✓</Text> : null}
                        </View>
                        <View style={styles.chMeta}>
                          <Text style={styles.chTitle} numberOfLines={1}>{item.name}</Text>
                          <Text style={styles.chSub}>{item.status}</Text>
                        </View>
                      </TouchableOpacity>
                    );
                  }}
                />

                {importedPreview.length > 0 && (
                  <TouchableOpacity style={styles.ctaFullRed} onPress={saveImportedToFavorites}>
                    <Text style={styles.ctaFullRedTxt}>
                      Salvar marcados ({importSelectedUrls.size}) nos Favoritos
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>
        )}

        {/* ===================== ABA 2: CORRIGIR MINHA LISTA M3U ===================== */}
        {activeTab === 2 && (
          <View style={styles.screenPad}>
            <Text style={styles.pageHeading}>Corrigir Minha Lista M3U</Text>
            <Text style={[styles.appSub, { marginBottom: 10 }]}>
              Testa sua lista pessoal e troca links fora do ar por equivalentes online
            </Text>

            {/* Card Arquivo Pessoal */}
            <View style={styles.personalFileCard}>
              <View style={styles.m3uIconBadge}>
                <Text style={{ color: '#E50914', fontWeight: '800', fontSize: 11 }}>.M3U</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.chTitle} numberOfLines={1}>{myListName}</Text>
                <Text style={styles.chSub}>
                  {myChannels.length} canais •{' '}
                  {myChannels.filter((c) => c.status === 'online').length} online •{' '}
                  {myChannels.filter((c) => c.replacementUrl).length} corrigidos
                </Text>
              </View>
              <TouchableOpacity style={styles.ghostBtn} onPress={handleLoadPersonalM3u}>
                <Text style={styles.ghostBtnTxt}>Carregar</Text>
              </TouchableOpacity>
            </View>

            {/* Ações do Corretor */}
            <View style={{ flexDirection: 'row', gap: 8, marginVertical: 10 }}>
              <TouchableOpacity style={[styles.ghostBtn, { flex: 1 }]} onPress={handleTestMyList}>
                <Text style={styles.ghostBtnTxt}>
                  {isTestingMyList
                    ? `Cancelar (${myTestProgress.done}/${myTestProgress.total})`
                    : '⚡ 1. Testar lista'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.redBtn, { flex: 1 }]} onPress={handleFindReplacements}>
                <Text style={styles.redBtnTxt}>🔍 2. Buscar substitutos</Text>
              </TouchableOpacity>
            </View>

            <FlatList
              data={myChannels}
              keyExtractor={(item, idx) => `${item.url}_${idx}`}
              contentContainerStyle={{ gap: 8, paddingBottom: 12 }}
              renderItem={({ item }) => {
                const isFuzzy = item.replacementStatus === 'substituído (revisar)';
                const isSub = item.replacementStatus === 'substituído';
                return (
                  <TouchableOpacity
                    style={styles.fixCard}
                    onPress={() => {
                      setManualFixTarget(item);
                      setManualCustomUrl(item.replacementUrl || '');
                    }}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.chTitle} numberOfLines={1}>{item.name}</Text>
                        <Text
                          style={{
                            fontSize: 11,
                            marginTop: 2,
                            color: item.status === 'online' ? '#22C55E' : '#EF4444',
                          }}
                        >
                          Original: {item.status}
                          {item.latencyMs ? ` (${item.latencyMs} ms)` : ''}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.pingPill,
                          isSub
                            ? styles.pingOnline
                            : isFuzzy
                            ? styles.pingInvalid
                            : styles.pingUntested,
                        ]}
                      >
                        <Text
                          style={{
                            fontSize: 10,
                            fontWeight: '700',
                            color: isSub ? '#22C55E' : isFuzzy ? '#F59E0B' : '#A3A3B5',
                          }}
                        >
                          {item.replacementStatus}
                        </Text>
                      </View>
                    </View>

                    {item.replacementName ? (
                      <View style={styles.fixReplacementLine}>
                        <Text style={{ color: isFuzzy ? '#F59E0B' : '#22C55E', fontSize: 11.5, fontWeight: '700' }}>
                          ↳ Novo: {item.replacementName} (toque p/ editar)
                        </Text>
                      </View>
                    ) : item.status !== 'online' ? (
                      <Text style={{ color: '#6E6E82', fontSize: 10.5, marginTop: 6 }}>
                        Toque aqui para escolher um link substituto manualmente
                      </Text>
                    ) : null}
                  </TouchableOpacity>
                );
              }}
              ListEmptyComponent={
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyBoxTxt}>
                    Toque em "Carregar" acima para abrir sua lista .m3u/.m3u8 pessoal e consertar os canais fora do ar!
                  </Text>
                </View>
              }
            />

            {myChannels.length > 0 && (
              <TouchableOpacity style={styles.ctaFullRed} onPress={handleSaveCorrectedM3u}>
                <Text style={styles.ctaFullRedTxt}>Salvar / Compartilhar Lista Corrigida (.M3U)</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* ===================== ABA 3: FONTES & EXPORTAÇÃO M3U ===================== */}
        {activeTab === 3 && (
          <ScrollView style={styles.screenPad} contentContainerStyle={{ paddingBottom: 28 }}>
            <View style={styles.headerRow}>
              <Text style={styles.pageHeading}>Fontes & Exportação</Text>
              <TouchableOpacity
                style={styles.redBtn}
                onPress={() => handleUpdateSources()}
                disabled={isUpdatingSources}
              >
                <Text style={styles.redBtnTxt}>
                  {isUpdatingSources ? 'Baixando...' : '↻ Atualizar fontes'}
                </Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.sectionLabel}>FONTES PÚBLICAS LEGAIS</Text>
            <View style={{ gap: 8, marginBottom: 18 }}>
              {Object.keys(SOURCES).map((srcName) => {
                const isOn = !!enabledSources[srcName];
                return (
                  <TouchableOpacity
                    key={srcName}
                    style={styles.sourceRow}
                    onPress={() =>
                      setEnabledSources((prev) => ({ ...prev, [srcName]: !prev[srcName] }))
                    }
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.chTitle}>{srcName}</Text>
                      <Text style={styles.chSub} numberOfLines={1}>{SOURCES[srcName]}</Text>
                    </View>
                    <View style={[styles.switchTrack, isOn && styles.switchTrackOn]}>
                      <View style={[styles.switchThumb, isOn && styles.switchThumbOn]} />
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Painel Exportar Lista M3U (Escopo explícito ✓ da v2) */}
            <View style={styles.exportPanel}>
              <Text style={{ color: '#FFF', fontSize: 16, fontWeight: '800' }}>
                Exportar Lista M3U
              </Text>
              <Text style={[styles.chSub, { marginBottom: 10 }]}>
                Pronta para TV Box (TiviMate, OTT Navigator), VLC ou Kodi
              </Text>

              <Text style={styles.sectionLabel}>ESCOPO DA EXPORTAÇÃO</Text>

              <TouchableOpacity
                style={[styles.radioCard, exportScope === 'selected' && styles.radioCardSelected]}
                onPress={() => setExportScope('selected')}
              >
                <View style={[styles.radioOuter, exportScope === 'selected' && { borderColor: '#E50914' }]}>
                  {exportScope === 'selected' ? <View style={styles.radioInner} /> : null}
                </View>
                <Text style={{ color: '#FFF', fontSize: 12.5, fontWeight: '700' }}>
                  Somente selecionados com ✓ ({selectedUrls.size} canais)
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.radioCard, exportScope === 'visible' && styles.radioCardSelected]}
                onPress={() => setExportScope('visible')}
              >
                <View style={[styles.radioOuter, exportScope === 'visible' && { borderColor: '#E50914' }]}>
                  {exportScope === 'visible' ? <View style={styles.radioInner} /> : null}
                </View>
                <Text style={{ color: '#D4D4E0', fontSize: 12.5, fontWeight: '600' }}>
                  Todos visíveis na lista atual ({visibleChannels.length} canais)
                </Text>
              </TouchableOpacity>

              <Text style={[styles.sectionLabel, { marginTop: 12 }]}>OPÇÕES DE QUALIDADE & TV BOX</Text>

              <TouchableOpacity
                style={styles.optRow}
                onPress={() => setExportOnlyOnline((v) => !v)}
              >
                <View style={[styles.checkbox, exportOnlyOnline && styles.checkboxChecked]}>
                  {exportOnlyOnline ? <Text style={styles.checkMark}>✓</Text> : null}
                </View>
                <Text style={styles.optTxt}>Exportar somente canais Online</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.optRow} onPress={() => setExportDedup((v) => !v)}>
                <View style={[styles.checkbox, exportDedup && styles.checkboxChecked]}>
                  {exportDedup ? <Text style={styles.checkMark}>✓</Text> : null}
                </View>
                <Text style={styles.optTxt}>Deduplicar por nome (mantém menor latência)</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.optRow}
                onPress={() => setExportIncludeEpg((v) => !v)}
              >
                <View style={[styles.checkbox, exportIncludeEpg && styles.checkboxChecked]}>
                  {exportIncludeEpg ? <Text style={styles.checkMark}>✓</Text> : null}
                </View>
                <Text style={styles.optTxt}>Incluir Guia de Programação EPG Brasil (x-tvg-url)</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.ctaFullRed, { marginTop: 14 }]}
                onPress={handleExportMainM3u}
              >
                <Text style={styles.ctaFullRedTxt}>⬇ Gerar & Compartilhar .M3U</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.ghostBtn, { marginTop: 8, alignItems: 'center' }]}
                onPress={handleExportCsvReport}
              >
                <Text style={styles.ghostBtnTxt}>📊 Exportar Relatório CSV (Excel)</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        )}

        {/* Modal de Substituição Manual (igual ao ManualFixDialog da v2) */}
        <Modal visible={!!manualFixTarget} transparent animationType="slide">
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <Text style={{ color: '#FFF', fontSize: 16, fontWeight: '800' }}>
                Substituir Canal Manualmente
              </Text>
              <Text style={{ color: '#A3A3B5', fontSize: 12, marginTop: 2, marginBottom: 10 }}>
                Canal original: {manualFixTarget?.name}
              </Text>

              <Text style={styles.sectionLabel}>DIGITAR LINK DIRETO</Text>
              <View style={{ flexDirection: 'row', gap: 6, marginBottom: 12 }}>
                <TextInput
                  style={[styles.searchBox, { flex: 1, color: '#FFF', paddingHorizontal: 10 }]}
                  placeholder="https://servidor/stream.m3u8"
                  placeholderTextColor="#6E6E82"
                  value={manualCustomUrl}
                  onChangeText={setManualCustomUrl}
                />
                <TouchableOpacity
                  style={styles.redBtn}
                  onPress={() => {
                    if (!manualFixTarget || !manualCustomUrl.trim()) return;
                    setMyChannels((prev) =>
                      prev.map((c) =>
                        c.url === manualFixTarget.url
                          ? {
                              ...c,
                              replacementUrl: manualCustomUrl.trim(),
                              replacementName: 'Link manual',
                              replacementStatus: 'substituído',
                            }
                          : c
                      )
                    );
                    setManualFixTarget(null);
                  }}
                >
                  <Text style={styles.redBtnTxt}>Aplicar</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.sectionLabel}>OU ESCOLHER UM CANAL DA BASE</Text>
              <TextInput
                style={[styles.searchBox, { color: '#FFF', paddingHorizontal: 10, marginBottom: 8 }]}
                placeholder="Buscar canal na base..."
                placeholderTextColor="#6E6E82"
                value={manualSearchOnline}
                onChangeText={setManualSearchOnline}
              />

              <FlatList
                data={channels.filter(
                  (c) =>
                    !manualSearchOnline.trim() ||
                    c.name.toLowerCase().includes(manualSearchOnline.toLowerCase())
                )}
                keyExtractor={(item) => item.url}
                style={{ maxHeight: 220 }}
                renderItem={({ item }) => (
                  <TouchableOpacity
                    style={[styles.chCard, { marginBottom: 6, paddingVertical: 8 }]}
                    onPress={() => {
                      if (!manualFixTarget) return;
                      setMyChannels((prev) =>
                        prev.map((c) =>
                          c.url === manualFixTarget.url
                            ? {
                                ...c,
                                replacementUrl: item.url,
                                replacementName: item.name,
                                replacementStatus: 'substituído',
                              }
                            : c
                        )
                      );
                      setManualFixTarget(null);
                      showToast(`Substituído por ${item.name}!`);
                    }}
                  >
                    <View style={styles.chMeta}>
                      <Text style={styles.chTitle} numberOfLines={1}>{item.name}</Text>
                      <Text style={styles.chSub}>
                        {item.status} {item.latencyMs ? `• ${item.latencyMs} ms` : ''}
                      </Text>
                    </View>
                  </TouchableOpacity>
                )}
              />

              <TouchableOpacity
                style={[styles.ghostBtn, { marginTop: 10, alignItems: 'center' }]}
                onPress={() => setManualFixTarget(null)}
              >
                <Text style={styles.ghostBtnTxt}>Fechar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        {/* Toast Flutuante */}
        {toastMsg ? (
          <View style={styles.toast}>
            <Text style={styles.toastTxt}>{toastMsg}</Text>
          </View>
        ) : null}

        {/* Barra de Navegação Inferior (4 Abas do Figma) */}
        <View style={styles.bottomNav}>
          {(
            [
              [0, '📺', 'Canais'],
              [1, '★', 'Favoritos'],
              [2, '🛠️', 'Corrigir M3U'],
              [3, '⚙️', 'Fontes & Exp.'],
            ] as const
          ).map(([idx, ico, lbl]) => {
            const act = activeTab === idx;
            return (
              <TouchableOpacity
                key={idx}
                style={styles.navItem}
                onPress={() => setActiveTab(idx)}
              >
                {act ? <View style={styles.navActiveBar} /> : null}
                <Text style={{ fontSize: 16, color: act ? '#E50914' : '#6E6E82' }}>{ico}</Text>
                <Text style={[styles.navLabel, act && styles.navLabelActive]}>{lbl}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: '#0D0D10',
    paddingTop: Platform.OS === 'android' ? RNStatusBar.currentHeight || 0 : 0,
  },
  container: {
    flex: 1,
    backgroundColor: '#0D0D10',
    maxWidth: 520,
    width: '100%',
    alignSelf: 'center',
  },
  screenPad: {
    flex: 1,
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    gap: 8,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  logoB: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: '#E50914',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoBTxt: { color: '#FFF', fontWeight: '900', fontSize: 18 },
  appTitle: { color: '#FFF', fontSize: 17, fontWeight: '800' },
  mgrBadge: {
    backgroundColor: '#3B1014',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  mgrBadgeTxt: { color: '#E50914', fontSize: 9.5, fontWeight: '800' },
  appSub: { color: '#A3A3B5', fontSize: 11 },
  pageHeading: { color: '#FFF', fontSize: 19, fontWeight: '800' },
  redBtn: {
    backgroundColor: '#E50914',
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtn: {
    backgroundColor: '#272732',
    borderWidth: 1,
    borderColor: '#F59E0B',
  },
  redBtnTxt: { color: '#FFF', fontSize: 12, fontWeight: '700' },
  outlineRedBtn: {
    backgroundColor: '#272732',
    borderWidth: 1,
    borderColor: '#E50914',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  outlineRedTxt: { color: '#FFF', fontSize: 11.5, fontWeight: '700' },
  ghostBtn: {
    backgroundColor: '#272732',
    borderWidth: 1,
    borderColor: '#2E2E3A',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 9,
    justifyContent: 'center',
  },
  ghostBtnTxt: { color: '#FFF', fontSize: 12, fontWeight: '600' },
  searchBox: {
    backgroundColor: '#16161C',
    borderWidth: 1,
    borderColor: '#2E2E3A',
    borderRadius: 10,
    height: 40,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: {
    flex: 1,
    color: '#FFF',
    fontSize: 13,
    height: '100%',
  },
  chip: {
    backgroundColor: '#16161C',
    borderWidth: 1,
    borderColor: '#2E2E3A',
    paddingHorizontal: 12,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipActive: {
    backgroundColor: '#E50914',
    borderColor: '#E50914',
  },
  chipTxt: { color: '#A3A3B5', fontSize: 11.5, fontWeight: '600' },
  chipTxtActive: { color: '#FFF', fontWeight: '700' },
  selStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  selCountTxt: { color: '#A3A3B5', fontSize: 11.5, fontWeight: '700' },
  miniActionBtn: {
    backgroundColor: '#1E1E26',
    borderWidth: 1,
    borderColor: '#2E2E3A',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  miniActionTxt: { color: '#FFF', fontSize: 10.5, fontWeight: '600' },
  exportLinkTxt: { color: '#E50914', fontSize: 12, fontWeight: '700' },
  chCard: {
    backgroundColor: '#1E1E26',
    borderWidth: 1.2,
    borderColor: '#2E2E3A',
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  chCardActive: {
    borderColor: '#E50914',
    backgroundColor: '#25171B',
  },
  checkbox: {
    width: 21,
    height: 21,
    borderRadius: 5,
    borderWidth: 1.6,
    borderColor: '#6E6E82',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: '#E50914',
    borderColor: '#E50914',
  },
  checkMark: { color: '#FFF', fontSize: 13, fontWeight: '900' },
  logoImg: {
    width: 40,
    height: 40,
    borderRadius: 9,
    backgroundColor: '#121217',
    resizeMode: 'contain',
  },
  avatarBox: {
    width: 40,
    height: 40,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#FFF', fontSize: 10.5, fontWeight: '800' },
  chMeta: { flex: 1 },
  chTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chTitle: { color: '#FFF', fontSize: 13.5, fontWeight: '700', flexShrink: 1 },
  nowTag: {
    backgroundColor: '#3B1014',
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
  },
  nowTagTxt: { color: '#E50914', fontSize: 8.5, fontWeight: '800' },
  chSub: { color: '#A3A3B5', fontSize: 11, marginTop: 2 },
  rightCol: { alignItems: 'flex-end' },
  pingPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  pingOnline: { backgroundColor: '#0F2E1C' },
  pingOffline: { backgroundColor: '#361316' },
  pingInvalid: { backgroundColor: '#33240A' },
  pingUntested: { backgroundColor: '#272732' },
  pingTxt: { fontSize: 10, fontWeight: '700' },
  statusMicro: { color: '#6E6E82', fontSize: 8.5, marginTop: 3 },
  emptyBox: {
    padding: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBoxTxt: { color: '#A3A3B5', fontSize: 12.5, textAlign: 'center', lineHeight: 19 },
  ctaFullRed: {
    backgroundColor: '#E50914',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  ctaFullRedTxt: { color: '#FFF', fontSize: 13.5, fontWeight: '800' },
  personalFileCard: {
    backgroundColor: '#16161C',
    borderWidth: 1.2,
    borderColor: '#E50914',
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  m3uIconBadge: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#3B1014',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fixCard: {
    backgroundColor: '#1E1E26',
    borderWidth: 1,
    borderColor: '#2E2E3A',
    borderRadius: 12,
    padding: 12,
  },
  fixReplacementLine: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#2E2E3A',
  },
  sectionLabel: {
    color: '#6E6E82',
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  sourceRow: {
    backgroundColor: '#1E1E26',
    borderWidth: 1,
    borderColor: '#2E2E3A',
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  switchTrack: {
    width: 44,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#272732',
    padding: 3,
    justifyContent: 'center',
  },
  switchTrackOn: { backgroundColor: '#E50914' },
  switchThumb: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FFF',
  },
  switchThumbOn: { alignSelf: 'flex-end' },
  exportPanel: {
    backgroundColor: '#16161C',
    borderWidth: 1.2,
    borderColor: '#2E2E3A',
    borderRadius: 16,
    padding: 14,
  },
  radioCard: {
    backgroundColor: '#1E1E26',
    borderWidth: 1,
    borderColor: '#2E2E3A',
    borderRadius: 10,
    padding: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
  },
  radioCardSelected: {
    backgroundColor: '#3B1014',
    borderColor: '#E50914',
  },
  radioOuter: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#6E6E82',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#E50914' },
  optRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  optTxt: { color: '#FFF', fontSize: 12.5, fontWeight: '600', flex: 1 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.75)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#16161C',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    borderTopWidth: 1,
    borderColor: '#2E2E3A',
  },
  toast: {
    position: 'absolute',
    bottom: 78,
    left: 18,
    right: 18,
    backgroundColor: '#181822',
    borderWidth: 1,
    borderColor: '#E50914',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  toastTxt: { color: '#FFF', fontSize: 12, fontWeight: '700', textAlign: 'center' },
  bottomNav: {
    height: 64,
    backgroundColor: '#111116',
    borderTopWidth: 1,
    borderTopColor: '#2E2E3A',
    flexDirection: 'row',
  },
  navItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  navActiveBar: {
    position: 'absolute',
    top: 0,
    width: 44,
    height: 3,
    borderRadius: 2,
    backgroundColor: '#E50914',
  },
  navLabel: { color: '#6E6E82', fontSize: 10.5, fontWeight: '600', marginTop: 2 },
  navLabelActive: { color: '#E50914', fontWeight: '700' },
});
