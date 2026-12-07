import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudUpload,
  Eye,
  FileText,
  Folder,
  FolderPlus,
  Home,
  Layers,
  List,
  Play,
  Plus,
  RotateCcw,
  Search,
  Shuffle,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type {
  DocumentSummary,
  PdfDocument,
  PronunciationInfo,
  StudyCard,
  StudyFilter,
  StudyOverview,
  StudyRating,
  StudySummary,
  VocabFile,
  VocabFolder,
  VocabFolderWithProgress,
} from '../types/erd';
import {
  addCardToVocabFileApi,
  createStudyCardApi,
  createVocabFileApi,
  createVocabFolderApi,
  deleteVocabFileApi,
  deleteVocabFolderApi,
  fetchPronunciation,
  fetchStudyDeck,
  fetchStudyOverview,
  fetchVocabFileStudyDeck,
  importPdfToVocabFileApi,
  logStudySession,
  removeCardFromVocabFileApi,
  submitCardReview,
  syncVocabFileDriveApi,
} from '../services/api';

interface StudyFlashcardsViewProps {
  doc: PdfDocument | null;
  recentDocs: DocumentSummary[];
  reverseDirection?: boolean;
  onJumpToPdfPage: (docId: string, pageNumber: number) => void;
  onGoToReview: () => void;
  onCardCreated: (documentId: string) => Promise<void>;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

type DeckSelection =
  | { kind: 'home' }
  | { kind: 'library' }
  | { kind: 'create' }
  | { kind: 'all' }
  | { kind: 'doc'; id: string }
  | { kind: 'vocab_file'; id: string };

type ViewMode = 'flip' | 'list';

const MASTERY_LABELS: Record<string, string> = {
  new: 'Thẻ mới',
  learning: 'Đang học',
  mastered: 'Đã thuộc',
};

function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const normalized = /([zZ]|[+-]\d{2}:\d{2})$/.test(iso) ? iso : `${iso}Z`;
  const ts = Date.parse(normalized);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ trước`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay === 1) return 'Hôm qua';
  if (diffDay < 30) return `${diffDay} ngày trước`;
  return new Date(ts).toLocaleDateString('vi-VN');
}

function speakWithBrowserTts(text: string, accent: 'uk' | 'us') {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  const lang = accent === 'uk' ? 'en-GB' : 'en-US';
  utterance.lang = lang;
  utterance.rate = 0.92;
  const voices = window.speechSynthesis.getVoices();
  const matched = voices.find((v) => v.lang.toLowerCase().startsWith(lang.toLowerCase()));
  if (matched) utterance.voice = matched;
  window.speechSynthesis.speak(utterance);
}

export const StudyFlashcardsView: React.FC<StudyFlashcardsViewProps> = ({
  doc: _doc,
  recentDocs,
  reverseDirection = false,
  onJumpToPdfPage,
  onGoToReview,
  onCardCreated,
  onNotify,
}) => {
  const location = useLocation();
  const navigate = useNavigate();

  const [overview, setOverview] = useState<StudyOverview | null>(null);
  const [folders, setFolders] = useState<VocabFolderWithProgress[]>([]);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const isLearnMode = useMemo(
    () =>
      Boolean(
        location.pathname === '/study/all/learn' ||
          matchPath('/study/file/:fileId/learn', location.pathname) ||
          matchPath('/study/doc/:docId/learn', location.pathname),
      ),
    [location.pathname],
  );

  const selection: DeckSelection = useMemo(() => {
    const fileLearnMatch = matchPath('/study/file/:fileId/learn', location.pathname);
    if (fileLearnMatch?.params.fileId) {
      return { kind: 'vocab_file', id: fileLearnMatch.params.fileId };
    }
    const fileMatch = matchPath('/study/file/:fileId', location.pathname);
    if (fileMatch?.params.fileId) {
      return { kind: 'vocab_file', id: fileMatch.params.fileId };
    }
    const docLearnMatch = matchPath('/study/doc/:docId/learn', location.pathname);
    if (docLearnMatch?.params.docId) {
      return { kind: 'doc', id: docLearnMatch.params.docId };
    }
    const docMatch = matchPath('/study/doc/:docId', location.pathname);
    if (docMatch?.params.docId) {
      return { kind: 'doc', id: docMatch.params.docId };
    }
    if (location.pathname === '/study/all/learn' || location.pathname === '/study/all') {
      return { kind: 'all' };
    }
    if (location.pathname === '/study/library') {
      return { kind: 'library' };
    }
    if (location.pathname === '/study/create') {
      return { kind: 'create' };
    }
    return { kind: 'home' };
  }, [location.pathname]);

  const learnUrl = useMemo(() => {
    if (selection.kind === 'vocab_file') return `/study/file/${selection.id}/learn`;
    if (selection.kind === 'doc') return `/study/doc/${selection.id}/learn`;
    if (selection.kind === 'all') return '/study/all/learn';
    return '/study/all/learn';
  }, [selection]);

  const exitLearnUrl = useMemo(() => {
    if (selection.kind === 'vocab_file') return `/study/file/${selection.id}`;
    if (selection.kind === 'doc') return `/study/doc/${selection.id}`;
    if (selection.kind === 'all') return '/study/all';
    return '/study';
  }, [selection]);

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const setSelection = useCallback(
    (next: DeckSelection) => {
      setMobileDrawerOpen(false);
      if (next.kind === 'home') navigate('/study');
      else if (next.kind === 'library') navigate('/study/library');
      else if (next.kind === 'create') navigate('/study/create');
      else if (next.kind === 'all') navigate('/study/all');
      else if (next.kind === 'vocab_file') navigate(`/study/file/${next.id}`);
      else navigate(`/study/doc/${next.id}`);
    },
    [navigate],
  );

  const goBackOrFallback = useCallback(
    (fallbackPath: string) => {
      const idx =
        typeof window !== 'undefined' &&
        window.history.state &&
        typeof window.history.state.idx === 'number'
          ? window.history.state.idx
          : 0;
      if (idx > 0) {
        navigate(-1);
      } else {
        navigate(fallbackPath);
      }
    },
    [navigate],
  );
  const [viewMode, setViewMode] = useState<ViewMode>('flip');
  const [filter, setFilter] = useState<StudyFilter>('all');

  // Create Folder / File inline state
  const [showNewFolderForm, setShowNewFolderForm] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [addingFileInFolderId, setAddingFileInFolderId] = useState<string | null>(null);
  const [newFileName, setNewFileName] = useState('');
  const [newFileImportDocId, setNewFileImportDocId] = useState('');
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);

  // Create Deck ("Thẻ ghi nhớ") page state
  const [createDeckName, setCreateDeckName] = useState('');
  const [createDeckFolderId, setCreateDeckFolderId] = useState('');
  const [createDeckNewFolderName, setCreateDeckNewFolderName] = useState('');
  const [createDeckImportDocId, setCreateDeckImportDocId] = useState('');
  const [createDeckRows, setCreateDeckRows] = useState<Array<{ term: string; definition: string }>>([
    { term: '', definition: '' },
    { term: '', definition: '' },
  ]);
  const [isSubmittingDeck, setIsSubmittingDeck] = useState(false);

  // Study home search & Jump back in carousel
  const [homeSearch, setHomeSearch] = useState('');
  const [jumpActiveIndex, setJumpActiveIndex] = useState(0);
  const jumpTrackRef = useRef<HTMLDivElement | null>(null);

  // Add Card panel state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newTerm, setNewTerm] = useState('');
  const [newDef, setNewDef] = useState('');
  const [isCreatingCard, setIsCreatingCard] = useState(false);
  const [createFeedback, setCreateFeedback] = useState<string | null>(null);

  // Import from PDF dropdown inside a VocabFile
  const [importDocChoice, setImportDocChoice] = useState('');

  // Study deck & round state
  const [summary, setSummary] = useState<StudySummary>({
    total: 0,
    due: 0,
    new_count: 0,
    learning: 0,
    mastered: 0,
  });
  const [deck, setDeck] = useState<StudyCard[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [showContext, setShowContext] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [roundFinished, setRoundFinished] = useState(false);
  const [knownIds, setKnownIds] = useState<string[]>([]);
  const [missedIds, setMissedIds] = useState<string[]>([]);

  // Audio & IPA cache
  const pronCacheRef = useRef<Map<string, PronunciationInfo>>(new Map());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [pronInfo, setPronInfo] = useState<PronunciationInfo | null>(null);
  const [playingAccent, setPlayingAccent] = useState<'uk' | 'us' | null>(null);

  const refreshFolders = useCallback(async () => {
    try {
      const data = await fetchStudyOverview();
      setOverview(data);
      setFolders(data.folders);
      setExpandedFolders((prev) => {
        const next = { ...prev };
        for (const f of data.folders) {
          if (next[f.id] === undefined) next[f.id] = true;
        }
        return next;
      });
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Lỗi tải tổng quan học tập');
    }
  }, [onNotify]);

  useEffect(() => {
    refreshFolders();
  }, [refreshFolders]);

  useEffect(() => {
    if (selection.kind === 'home') {
      refreshFolders();
    }
  }, [selection.kind, refreshFolders]);

  const activeVocabFileInfo = useMemo<{ folder: VocabFolder; file: VocabFile } | null>(() => {
    if (selection.kind !== 'vocab_file') return null;
    for (const folder of folders) {
      const found = folder.files.find((f) => f.id === selection.id);
      if (found) return { folder, file: found };
    }
    return null;
  }, [folders, selection]);

  const loadDeck = useCallback(
    async (sel: DeckSelection, selectedFilter: StudyFilter) => {
      if (sel.kind === 'home' || sel.kind === 'library' || sel.kind === 'create') {
        setDeck([]);
        setIsLoading(false);
        return;
      }
      setIsLoading(true);
      try {
        const data =
          sel.kind === 'vocab_file'
            ? await fetchVocabFileStudyDeck(sel.id, selectedFilter)
            : await fetchStudyDeck(sel.kind === 'doc' ? sel.id : 'all', selectedFilter);
        setSummary(data.summary);
        setDeck(data.cards);
        setCurrentIndex(0);
        setIsFlipped(false);
        setShowContext(false);
        setRoundFinished(false);
        setKnownIds([]);
        setMissedIds([]);
      } finally {
        setIsLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    loadDeck(selection, filter);
  }, [selection, filter, loadDeck]);

  const currentCard = deck[currentIndex] || null;

  useEffect(() => {
    if (!currentCard) {
      setPronInfo(null);
      return;
    }
    const key = currentCard.term.trim().toLowerCase();
    const cached = pronCacheRef.current.get(key);
    if (cached) {
      setPronInfo(cached);
      return;
    }
    let cancelled = false;
    setPronInfo(null);
    fetchPronunciation(currentCard.term).then((info) => {
      if (!cancelled) {
        pronCacheRef.current.set(key, info);
        setPronInfo(info);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentCard]);

  const playWordAudio = useCallback(
    async (term: string, accent: 'uk' | 'us', e?: React.MouseEvent) => {
      e?.stopPropagation();
      const key = term.trim().toLowerCase();
      let info = pronCacheRef.current.get(key);
      if (!info) {
        info = await fetchPronunciation(term);
        pronCacheRef.current.set(key, info);
      }
      const url = accent === 'uk' ? info.audio_uk : info.audio_us;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (url) {
        const audio = new Audio(url);
        audioRef.current = audio;
        setPlayingAccent(accent);
        audio.onended = () => setPlayingAccent(null);
        audio.onerror = () => {
          setPlayingAccent(null);
          speakWithBrowserTts(term, accent);
        };
        audio.play().catch(() => {
          setPlayingAccent(null);
          speakWithBrowserTts(term, accent);
        });
      } else {
        setPlayingAccent(accent);
        speakWithBrowserTts(term, accent);
        setTimeout(() => setPlayingAccent(null), 900);
      }
    },
    [],
  );

  // --- Folder & File CRUD Handlers ---

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      const created = await createVocabFolderApi({ name: newFolderName.trim() });
      setNewFolderName('');
      setShowNewFolderForm(false);
      await refreshFolders();
      if (created.drive_warning) {
        onNotify('info', created.drive_warning);
      } else if (created.drive_folder_id) {
        onNotify('success', `Đã tạo thư mục "${created.name}" trên MySQL & Google Drive.`);
      } else {
        onNotify('success', `Đã tạo thư mục "${created.name}".`);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Lỗi tạo thư mục');
    }
  };

  const handleDeleteFolder = async (folder: VocabFolder, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteVocabFolderApi(folder.id);
      if (selection.kind === 'vocab_file' && folder.files.some((f) => f.id === selection.id)) {
        setSelection({ kind: 'home' });
      }
      await refreshFolders();
      onNotify('info', `Đã xóa thư mục "${folder.name}".`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Lỗi xóa thư mục');
    }
  };

  const handleCreateFile = async (folderId: string, e: React.FormEvent) => {
    e.preventDefault();
    if (!newFileName.trim()) return;
    try {
      const res = await createVocabFileApi(folderId, {
        name: newFileName.trim(),
        document_id: newFileImportDocId || null,
      });
      setNewFileName('');
      setNewFileImportDocId('');
      setAddingFileInFolderId(null);
      await refreshFolders();
      setSelection({ kind: 'vocab_file', id: res.file.id });
      if (res.drive_warning) {
        onNotify('info', res.drive_warning);
      } else if (res.file.drive_file_id) {
        onNotify(
          'success',
          `Đã tạo file "${res.file.name}" (${res.imported_count} thẻ) và đồng bộ lên Google Drive.`,
        );
      } else {
        onNotify('success', `Đã tạo file "${res.file.name}".`);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Lỗi tạo file từ vựng');
    }
  };

  const handleDeleteFile = async (file: VocabFile, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteVocabFileApi(file.id);
      if (selection.kind === 'vocab_file' && selection.id === file.id) {
        setSelection({ kind: 'home' });
      }
      await refreshFolders();
      onNotify('info', `Đã xóa file "${file.name}".`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Lỗi xóa file từ vựng');
    }
  };

  const handleSyncDriveNow = async () => {
    if (!activeVocabFileInfo) return;
    setIsSyncingDrive(true);
    try {
      const res = await syncVocabFileDriveApi(activeVocabFileInfo.file.id);
      await refreshFolders();
      if (res.drive_warning) {
        onNotify('error', res.drive_warning);
      } else if (res.file.drive_file_id) {
        onNotify('success', `Đã đồng bộ "${res.file.name}.json" lên Google Drive thành công!`);
      } else {
        onNotify('info', 'Đã lưu bản sao local (chưa bật Google Drive trong backend/.env).');
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Lỗi đồng bộ Google Drive');
    } finally {
      setIsSyncingDrive(false);
    }
  };

  const handleImportFromPdf = async () => {
    if (!activeVocabFileInfo || !importDocChoice) return;
    try {
      const res = await importPdfToVocabFileApi(activeVocabFileInfo.file.id, importDocChoice);
      setImportDocChoice('');
      await refreshFolders();
      await loadDeck(selection, filter);
      if (res.drive_warning) {
        onNotify('info', `Đã import ${res.imported_count} thẻ. ${res.drive_warning}`);
      } else {
        onNotify(
          'success',
          `Đã import ${res.imported_count} thẻ từ PDF vào "${activeVocabFileInfo.file.name}" và đồng bộ Drive.`,
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Lỗi import từ PDF');
    }
  };

  const handleSubmitNewCard = async (keepOpen: boolean) => {
    if (!newTerm.trim() || !newDef.trim() || isCreatingCard) return;
    setIsCreatingCard(true);
    setCreateFeedback(null);
    try {
      if (selection.kind === 'vocab_file') {
        const res = await addCardToVocabFileApi(selection.id, {
          term: newTerm.trim(),
          definition: newDef.trim(),
        });
        await refreshFolders();
        await onCardCreated(res.card.document_id);
        await loadDeck(selection, filter);
        if (res.drive_warning) {
          onNotify('info', res.drive_warning);
        }
      } else {
        const created = await createStudyCardApi({
          document_id: selection.kind === 'doc' ? selection.id : null,
          term: newTerm.trim(),
          definition: newDef.trim(),
        });
        await onCardCreated(created.document_id);
        await loadDeck(selection, filter);
      }

      const addedTerm = newTerm.trim();
      setNewTerm('');
      setNewDef('');
      if (keepOpen) {
        setCreateFeedback(`Đã thêm thẻ "${addedTerm}". Bạn có thể nhập tiếp thẻ khác.`);
      } else {
        setShowAddForm(false);
      }
    } catch (err) {
      setCreateFeedback(err instanceof Error ? err.message : 'Lỗi tạo thẻ mới');
    } finally {
      setIsCreatingCard(false);
    }
  };

  const handleRemoveCardFromFile = async (cardId: string) => {
    if (selection.kind !== 'vocab_file') return;
    try {
      const res = await removeCardFromVocabFileApi(selection.id, cardId);
      await refreshFolders();
      await loadDeck(selection, filter);
      if (res.drive_warning) {
        onNotify('info', res.drive_warning);
      } else {
        onNotify('info', 'Đã xóa thẻ khỏi file và cập nhật Google Drive.');
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Lỗi xóa thẻ');
    }
  };

  // --- Flip & SRS Handlers ---

  const handleShuffle = () => {
    if (deck.length <= 1) return;
    const copy = [...deck];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    setDeck(copy);
    setCurrentIndex(0);
    setIsFlipped(false);
    setShowContext(false);
    setRoundFinished(false);
    setKnownIds([]);
    setMissedIds([]);
  };

  const handleRate = useCallback(
    async (rating: StudyRating) => {
      if (!currentCard || isSubmitting) return;
      setIsSubmitting(true);
      try {
        await submitCardReview(currentCard.id, rating);

        const isKnown = rating === 'good' || rating === 'easy';
        const nextKnown = isKnown
          ? Array.from(new Set([...knownIds, currentCard.id]))
          : knownIds.filter((id) => id !== currentCard.id);
        const nextMissed = !isKnown
          ? Array.from(new Set([...missedIds, currentCard.id]))
          : missedIds.filter((id) => id !== currentCard.id);

        setKnownIds(nextKnown);
        setMissedIds(nextMissed);

        if (currentIndex + 1 < deck.length) {
          setCurrentIndex((i) => i + 1);
          setIsFlipped(false);
          setShowContext(false);
        } else {
          setRoundFinished(true);
          await logStudySession({
            documentId: selection.kind === 'doc' ? selection.id : null,
            mode: 'flip',
            totalCards: deck.length,
            knownCount: nextKnown.length,
          });
          const refreshPromise =
            selection.kind === 'vocab_file'
              ? fetchVocabFileStudyDeck(selection.id, 'all')
              : fetchStudyDeck(selection.kind === 'doc' ? selection.id : 'all', 'all');
          refreshPromise.then((d) => setSummary(d.summary)).catch(() => {});
        }
      } finally {
        setIsSubmitting(false);
      }
    },
    [currentCard, currentIndex, deck.length, isSubmitting, knownIds, missedIds, selection],
  );

  const handleRetryMissed = () => {
    const missedCards = deck.filter((c) => missedIds.includes(c.id));
    if (missedCards.length === 0) {
      loadDeck(selection, filter);
      return;
    }
    setDeck(missedCards);
    setCurrentIndex(0);
    setIsFlipped(false);
    setShowContext(false);
    setRoundFinished(false);
    setKnownIds([]);
    setMissedIds([]);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (viewMode !== 'flip' || !currentCard || roundFinished) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsFlipped((f) => !f);
      } else if (e.key === 'ArrowRight') {
        if (currentIndex + 1 < deck.length) {
          setCurrentIndex((i) => i + 1);
          setIsFlipped(false);
          setShowContext(false);
        }
      } else if (e.key === 'ArrowLeft') {
        if (currentIndex > 0) {
          setCurrentIndex((i) => i - 1);
          setIsFlipped(false);
          setShowContext(false);
        }
      } else if (isLearnMode) {
        if (e.key === '1') handleRate('again');
        else if (e.key === '2') handleRate('hard');
        else if (e.key === '3') handleRate('good');
        else if (e.key === '4') handleRate('easy');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentCard, currentIndex, deck.length, handleRate, isLearnMode, roundFinished, viewMode]);

  const progressPct =
    deck.length > 0
      ? Math.round(((roundFinished ? deck.length : currentIndex + 1) / deck.length) * 100)
      : 0;

  const renderAudioControls = () =>
    currentCard && (
      <div className="study-audio-bar">
        <button
          type="button"
          className={`audio-accent-btn uk ${playingAccent === 'uk' ? 'playing' : ''}`}
          onClick={(e) => playWordAudio(currentCard.term, 'uk', e)}
          title={pronInfo?.audio_uk ? 'Phát âm chuẩn Anh-Anh (Dictionary MP3)' : 'Đọc Anh-Anh (TTS)'}
        >
          <Volume2 size={14} /> UK
        </button>
        <button
          type="button"
          className={`audio-accent-btn us ${playingAccent === 'us' ? 'playing' : ''}`}
          onClick={(e) => playWordAudio(currentCard.term, 'us', e)}
          title={pronInfo?.audio_us ? 'Phát âm chuẩn Anh-Mỹ (Dictionary MP3)' : 'Đọc Anh-Mỹ (TTS)'}
        >
          <Volume2 size={14} /> US
        </button>
        {(pronInfo?.ipa_uk || pronInfo?.ipa_us) && (
          <span className="ipa-pill">{pronInfo.ipa_uk || pronInfo.ipa_us}</span>
        )}
        {pronInfo?.source === 'dictionaryapi' && (
          <span className="audio-source-tag">Audio chuẩn</span>
        )}
      </div>
    );

  const handleCreateFullDeck = async (e: React.FormEvent) => {
    e.preventDefault();
    const deckName = createDeckName.trim();
    if (!deckName || isSubmittingDeck) return;

    setIsSubmittingDeck(true);
    try {
      let targetFolderId = createDeckFolderId;
      if (!targetFolderId) {
        const folderName = createDeckNewFolderName.trim() || 'Bộ thẻ ghi nhớ';
        const existing = folders.find(
          (f) => f.name.trim().toLowerCase() === folderName.toLowerCase(),
        );
        if (existing) {
          targetFolderId = existing.id;
        } else {
          const createdFolder = await createVocabFolderApi({ name: folderName });
          targetFolderId = createdFolder.id;
        }
      }

      const createdRes = await createVocabFileApi(targetFolderId, {
        name: deckName,
        document_id: createDeckImportDocId || null,
      });
      const createdFile = createdRes.file;

      const validRows = createDeckRows.filter((r) => r.term.trim() && r.definition.trim());
      for (const row of validRows) {
        await addCardToVocabFileApi(createdFile.id, {
          term: row.term.trim(),
          definition: row.definition.trim(),
        });
      }

      await refreshFolders();
      setCreateDeckName('');
      setCreateDeckNewFolderName('');
      setCreateDeckImportDocId('');
      setCreateDeckRows([
        { term: '', definition: '' },
        { term: '', definition: '' },
      ]);
      onNotify(
        'success',
        `Đã tạo bộ thẻ "${createdFile.name}"${validRows.length > 0 ? ` (${validRows.length} thẻ)` : ''}.`,
      );
      setSelection({ kind: 'vocab_file', id: createdFile.id });
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Lỗi tạo bộ thẻ ghi nhớ');
    } finally {
      setIsSubmittingDeck(false);
    }
  };

  const pdfDocsForImport = recentDocs.filter((d) => d.file_hash !== 'manual-deck-default');

  const activeDeckTitle = activeVocabFileInfo
    ? activeVocabFileInfo.file.name
    : selection.kind === 'doc'
      ? recentDocs.find((d) => d.id === selection.id)?.title || 'Bộ thẻ tài liệu'
      : 'Tất cả thẻ đã lưu';

  return (
    <div className={isLearnMode ? 'focus-learn-shell' : 'study-layout-grid'}>
      {!isLearnMode && mobileDrawerOpen && (
        <button
          type="button"
          className="mobile-drawer-backdrop"
          aria-label="Đóng danh sách thư mục"
          onClick={() => setMobileDrawerOpen(false)}
        />
      )}

      {/* Left Sidebar: Folders & Vocab Files Explorer (hidden in Focus Learn Mode) */}
      {!isLearnMode && (
      <aside className={`vocab-explorer-sidebar ${mobileDrawerOpen ? 'open' : ''}`}>
        <div className="explorer-header">
          <h3>Thư mục từ vựng</h3>
          <button
            type="button"
            className="btn-icon mobile-drawer-close-btn"
            aria-label="Đóng thư mục"
            onClick={() => setMobileDrawerOpen(false)}
          >
            <X size={16} />
          </button>
        </div>

        <div className="explorer-scroll">
          {/* Primary Study Navigation */}
          <div className="explorer-nav-group">
            <button
              type="button"
              className={`explorer-item ${selection.kind === 'home' ? 'active' : ''}`}
              onClick={() => setSelection({ kind: 'home' })}
            >
              <Home size={15} />
              <span className="explorer-item-name">Trang chủ</span>
            </button>
            <button
              type="button"
              className={`explorer-item ${selection.kind === 'library' ? 'active' : ''}`}
              onClick={() => setSelection({ kind: 'library' })}
            >
              <BookOpen size={15} />
              <span className="explorer-item-name">Thư viện của bạn</span>
            </button>
            <button
              type="button"
              className={`explorer-item ${selection.kind === 'create' ? 'active' : ''}`}
              onClick={() => setSelection({ kind: 'create' })}
            >
              <Layers size={15} />
              <span className="explorer-item-name">Thẻ ghi nhớ</span>
              <Plus size={13} className="explorer-item-trailing" />
            </button>
          </div>

          {/* Folder Tree (stretches down sidebar) */}
          <div className="explorer-section-label">THƯ MỤC ({folders.length})</div>
          {folders.length === 0 ? (
            <div className="explorer-empty">
              Chưa có thư mục nào. Bấm <strong>+ Thư mục</strong> để chia chủ đề học (VD: TOEIC,
              IELTS...).
            </div>
          ) : (
            folders.map((folder) => {
              const isOpen = expandedFolders[folder.id] ?? true;
              return (
                <div key={folder.id} className="folder-node">
                  <div className="folder-row">
                    <button
                      type="button"
                      className="folder-toggle-btn"
                      aria-expanded={isOpen}
                      onClick={() =>
                        setExpandedFolders((prev) => ({ ...prev, [folder.id]: !isOpen }))
                      }
                    >
                      <span className="folder-chevron">
                        {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </span>
                      <Folder size={15} className="folder-icon" />
                      <span className="folder-name" title={folder.name}>
                        {folder.name}
                      </span>
                      {folder.drive_folder_id && (
                        <span title="Đã tạo thư mục trên Google Drive">
                          <Cloud size={12} className="drive-cloud-icon" />
                        </span>
                      )}
                    </button>
                    <div className="folder-row-actions">
                      <button
                        type="button"
                        className="tiny-icon-btn"
                        aria-label={`Tạo file từ vựng trong ${folder.name}`}
                        title="Tạo file từ vựng mới trong thư mục này"
                        onClick={() => {
                          setExpandedFolders((prev) => ({ ...prev, [folder.id]: true }));
                          setAddingFileInFolderId(
                            addingFileInFolderId === folder.id ? null : folder.id,
                          );
                          setNewFileName('');
                          setNewFileImportDocId('');
                        }}
                      >
                        <Plus size={13} />
                      </button>
                      <button
                        type="button"
                        className="tiny-icon-btn danger"
                        aria-label={`Xóa thư mục ${folder.name}`}
                        title="Xóa thư mục"
                        onClick={(e) => handleDeleteFolder(folder, e)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="folder-children">
                      {addingFileInFolderId === folder.id && (
                        <form
                          className="explorer-inline-form nested"
                          onSubmit={(e) => handleCreateFile(folder.id, e)}
                        >
                          <input
                            type="text"
                            aria-label="Tên file từ vựng mới"
                            placeholder="Tên file từ vựng (VD: Unit 1)..."
                            value={newFileName}
                            onChange={(e) => setNewFileName(e.target.value)}
                            autoFocus
                            required
                          />
                          {pdfDocsForImport.length > 0 && (
                            <select
                              aria-label="Import thẻ từ PDF"
                              value={newFileImportDocId}
                              onChange={(e) => setNewFileImportDocId(e.target.value)}
                            >
                              <option value="">-- Tạo file trống --</option>
                              {pdfDocsForImport.map((d) => (
                                <option key={d.id} value={d.id}>
                                  Import từ PDF: {d.title} ({d.draft_count} thẻ)
                                </option>
                              ))}
                            </select>
                          )}
                          <div className="explorer-inline-actions">
                            <button
                              type="button"
                              className="btn-ghost-sm"
                              onClick={() => setAddingFileInFolderId(null)}
                            >
                              Hủy
                            </button>
                            <button type="submit" className="btn-primary-sm">
                              Tạo file
                            </button>
                          </div>
                        </form>
                      )}

                      {folder.files.length === 0 ? (
                        <div className="folder-empty-hint">Chưa có file — bấm + để tạo</div>
                      ) : (
                        folder.files.map((vf) => (
                          <div
                            key={vf.id}
                            className={`explorer-file-row ${
                              selection.kind === 'vocab_file' && selection.id === vf.id
                                ? 'active'
                                : ''
                            }`}
                          >
                            <button
                              type="button"
                              className="explorer-file-btn"
                              onClick={() => setSelection({ kind: 'vocab_file', id: vf.id })}
                            >
                              <FileText size={13} className="file-icon" />
                              <span className="explorer-item-name" title={vf.name}>
                                {vf.name}
                              </span>
                              <span className="count-pill">{vf.card_count}</span>
                              {vf.drive_file_id && (
                                <span title="Đã đồng bộ file JSON lên Google Drive">
                                  <Cloud size={11} className="drive-cloud-icon" />
                                </span>
                              )}
                            </button>
                            <button
                              type="button"
                              className="tiny-icon-btn danger"
                              aria-label={`Xóa file ${vf.name}`}
                              title="Xóa file từ vựng"
                              onClick={(e) => handleDeleteFile(vf, e)}
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          <div className="folder-node">
            <div className="folder-row">
              <button
                type="button"
                className="folder-toggle-btn"
                onClick={() => setShowNewFolderForm((v) => !v)}
              >
                <FolderPlus size={15} className="folder-icon" />
                <span className="folder-name">Tạo thư mục</span>
              </button>
            </div>
            {showNewFolderForm && (
              <form className="explorer-inline-form nested" onSubmit={handleCreateFolder}>
                <input
                  type="text"
                  aria-label="Tên thư mục mới"
                  placeholder="Tên thư mục (VD: TOEIC Part 5)..."
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  autoFocus
                  required
                />
                <div className="explorer-inline-actions">
                  <button
                    type="button"
                    className="btn-ghost-sm"
                    onClick={() => setShowNewFolderForm(false)}
                  >
                    Hủy
                  </button>
                  <button type="submit" className="btn-primary-sm">
                    Tạo
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </aside>
      )}

      {/* Right Main Area */}
      <section className={isLearnMode ? 'focus-learn-screen' : 'study-screen'}>
        {!isLearnMode && (
        <div className="mobile-study-bar">
          <button
            type="button"
            className="btn-secondary-sm mobile-drawer-toggle-btn"
            onClick={() => setMobileDrawerOpen(true)}
          >
            <Folder size={14} /> Thư mục &amp; Menu
          </button>
        </div>
        )}
        {selection.kind === 'create' ? (
          <div className="study-home-container">
            <div className="study-home-header">
              <div>
                <h2>Tạo bộ thẻ ghi nhớ mới</h2>
                <p>
                  Đặt tên bộ thẻ, chọn thư mục lưu và thêm các cặp thuật ngữ — định nghĩa để bắt đầu học ngay.
                </p>
              </div>
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={() => goBackOrFallback('/study/library')}
                title="Quay lại trang trước đó"
              >
                <ArrowLeft size={14} /> Quay lại
              </button>
            </div>

            <form className="study-create-deck-form" onSubmit={handleCreateFullDeck}>
              <div className="study-create-deck-meta">
                <label className="form-field">
                  <span>Tên bộ thẻ ghi nhớ</span>
                  <input
                    type="text"
                    placeholder="VD: IELTS Reading Unit 1, Từ vựng TOEIC..."
                    value={createDeckName}
                    onChange={(e) => setCreateDeckName(e.target.value)}
                    autoFocus
                    required
                  />
                </label>

                <label className="form-field">
                  <span>Lưu vào thư mục</span>
                  <select
                    value={createDeckFolderId}
                    onChange={(e) => setCreateDeckFolderId(e.target.value)}
                  >
                    <option value="">+ Tạo / dùng thư mục mới bên dưới</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({f.files.length} bộ thẻ)
                      </option>
                    ))}
                  </select>
                </label>

                {!createDeckFolderId && (
                  <label className="form-field">
                    <span>Tên thư mục mới (tùy chọn)</span>
                    <input
                      type="text"
                      placeholder="Mặc định: Bộ thẻ ghi nhớ"
                      value={createDeckNewFolderName}
                      onChange={(e) => setCreateDeckNewFolderName(e.target.value)}
                    />
                  </label>
                )}

                {pdfDocsForImport.length > 0 && (
                  <label className="form-field">
                    <span>Import sẵn thẻ từ PDF (tùy chọn)</span>
                    <select
                      value={createDeckImportDocId}
                      onChange={(e) => setCreateDeckImportDocId(e.target.value)}
                    >
                      <option value="">-- Không import, tự nhập bên dưới --</option>
                      {pdfDocsForImport.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.title} ({d.draft_count} thẻ)
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              <div className="study-create-rows-head">
                <strong>Danh sách thẻ ({createDeckRows.length})</strong>
                <button
                  type="button"
                  className="btn-secondary-sm"
                  onClick={() =>
                    setCreateDeckRows((prev) => [...prev, { term: '', definition: '' }])
                  }
                >
                  <Plus size={14} /> Thêm thẻ
                </button>
              </div>

              <div className="study-create-rows">
                {createDeckRows.map((row, idx) => (
                  <div key={idx} className="study-create-row">
                    <span className="study-create-row-num">{idx + 1}</span>
                    <input
                      type="text"
                      aria-label={`Thuật ngữ ${idx + 1}`}
                      placeholder="Thuật ngữ (VD: ubiquitous)"
                      value={row.term}
                      onChange={(e) =>
                        setCreateDeckRows((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, term: e.target.value } : item)),
                        )
                      }
                    />
                    <input
                      type="text"
                      aria-label={`Định nghĩa ${idx + 1}`}
                      placeholder="Định nghĩa / Nghĩa tiếng Việt"
                      value={row.definition}
                      onChange={(e) =>
                        setCreateDeckRows((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, definition: e.target.value } : item,
                          ),
                        )
                      }
                    />
                    <button
                      type="button"
                      className="tiny-icon-btn danger"
                      aria-label={`Xóa dòng ${idx + 1}`}
                      disabled={createDeckRows.length <= 1}
                      onClick={() =>
                        setCreateDeckRows((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>

              <div className="study-create-footer">
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={() => setSelection({ kind: 'home' })}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="btn-primary-sm"
                  disabled={!createDeckName.trim() || isSubmittingDeck}
                >
                  <Plus size={14} />
                  {isSubmittingDeck ? 'Đang tạo bộ thẻ...' : 'Tạo bộ thẻ & Học ngay'}
                </button>
              </div>
            </form>
          </div>
        ) : selection.kind === 'library' ? (
          <div className="study-home-container">
            {(() => {
              const allDecksByDate = folders
                .flatMap((folder) =>
                  folder.files.map((vf) => ({
                    id: vf.id,
                    title: vf.name,
                    folderName: folder.name,
                    cardCount: vf.card_count,
                    masteredCount: vf.mastered_count ?? 0,
                    dueCount: vf.due_count ?? 0,
                    progressPct: vf.progress_pct ?? 0,
                    createdAt: vf.created_at,
                    hasDrive: Boolean(vf.drive_file_id),
                  })),
                )
                .sort(
                  (a, b) =>
                    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
                );

              const q = homeSearch.trim().toLowerCase();
              const filtered = q
                ? allDecksByDate.filter(
                    (d) =>
                      d.title.toLowerCase().includes(q) ||
                      d.folderName.toLowerCase().includes(q),
                  )
                : allDecksByDate;

              // Group decks by creation date (newest first)
              const grouped: Array<{ dateLabel: string; items: typeof filtered }> = [];
              const todayKey = new Date().toLocaleDateString('vi-VN');
              for (const item of filtered) {
                const dt = new Date(item.createdAt);
                const rawDate = Number.isNaN(dt.getTime())
                  ? 'Không rõ ngày'
                  : dt.toLocaleDateString('vi-VN', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                    });
                const dateLabel =
                  !Number.isNaN(dt.getTime()) && dt.toLocaleDateString('vi-VN') === todayKey
                    ? `Hôm nay (${rawDate})`
                    : rawDate;
                const lastGroup = grouped[grouped.length - 1];
                if (lastGroup && lastGroup.dateLabel === dateLabel) {
                  lastGroup.items.push(item);
                } else {
                  grouped.push({ dateLabel, items: [item] });
                }
              }

              return (
                <>
                  <div className="study-home-header">
                    <div>
                      <h2>Thư viện của bạn</h2>
                      <p>
                        {allDecksByDate.length} bộ thẻ ghi nhớ — sắp xếp theo ngày tạo mới nhất.
                      </p>
                    </div>
                    <div className="study-home-actions">
                      <button
                        type="button"
                        className="btn-primary-sm"
                        onClick={() => setSelection({ kind: 'create' })}
                      >
                        <Plus size={14} /> Tạo bộ thẻ ghi nhớ
                      </button>
                    </div>
                  </div>

                  <div className="study-search-row">
                    <div className="study-search-bar">
                      <Search size={16} />
                      <input
                        type="search"
                        aria-label="Lọc bộ thẻ trong thư viện"
                        placeholder="Lọc bộ thẻ theo tên hoặc thư mục..."
                        value={homeSearch}
                        onChange={(e) => setHomeSearch(e.target.value)}
                      />
                    </div>
                  </div>

                  {grouped.length === 0 ? (
                    <div className="study-home-empty">
                      {q
                        ? `Không tìm thấy bộ thẻ nào khớp "${homeSearch}".`
                        : 'Chưa có bộ thẻ ghi nhớ nào. Bấm "Thẻ ghi nhớ" ở sidebar trái hoặc "Lưu vào thư mục" khi đọc PDF để tạo.'}
                    </div>
                  ) : (
                    <div className="study-library-timeline">
                      {grouped.map((group) => (
                        <div key={group.dateLabel} className="study-library-date-group">
                          <div className="study-library-date-label">{group.dateLabel}</div>
                          <div className="study-library-deck-list">
                            {group.items.map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                className="study-library-deck-row"
                                onClick={() => setSelection({ kind: 'vocab_file', id: item.id })}
                              >
                                <span className="study-recent-icon-box" aria-hidden="true">
                                  <FileText size={18} />
                                </span>
                                <span className="study-library-deck-main">
                                  <strong className="study-recent-row-title">{item.title}</strong>
                                  <span className="study-recent-row-meta">
                                    {item.cardCount} thẻ · {item.folderName} · {item.masteredCount}/{item.cardCount} đã thuộc
                                  </span>
                                </span>
                                <span className="study-library-deck-right">
                                  {item.dueCount > 0 && (
                                    <span className="study-due-badge">{item.dueCount} cần ôn</span>
                                  )}
                                  {item.hasDrive && (
                                    <span className="storage-badge gdrive">
                                      <Cloud size={11} /> Drive
                                    </span>
                                  )}
                                  <span className="study-progress-pct">{item.progressPct}%</span>
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        ) : selection.kind === 'home' ? (
          <div className="study-home-container">
            {(() => {
              const allFolderDecks = folders.flatMap((folder) =>
                folder.files.map((vf) => ({
                  id: vf.id,
                  title: vf.name,
                  subtitle: folder.name,
                  total_cards: vf.card_count,
                  mastered_count: vf.mastered_count ?? 0,
                  due_count: vf.due_count ?? 0,
                  progress_pct: vf.progress_pct ?? 0,
                  last_opened_at: vf.updated_at,
                })),
              );

              const recentFromOverview = (overview?.recent_decks ?? [])
                .filter((item) => item.kind === 'vocab_file')
                .map((item) => ({
                  id: item.id,
                  title: item.title,
                  subtitle: item.subtitle,
                  total_cards: item.total_cards,
                  mastered_count: item.mastered_count,
                  due_count: item.due_count,
                  progress_pct: item.progress_pct,
                  last_opened_at: item.last_opened_at,
                }));

              const baseDecks = recentFromOverview.length > 0 ? recentFromOverview : allFolderDecks;
              const q = homeSearch.trim().toLowerCase();
              const filteredDecks = q
                ? baseDecks.filter(
                    (d) =>
                      d.title.toLowerCase().includes(q) || d.subtitle.toLowerCase().includes(q),
                  )
                : baseDecks;
              const jumpDecks = filteredDecks.slice(0, 6);

              const scrollJumpTo = (idx: number) => {
                const safeIdx = Math.max(0, Math.min(jumpDecks.length - 1, idx));
                setJumpActiveIndex(safeIdx);
                const el = jumpTrackRef.current;
                if (!el) return;
                const card = el.children[safeIdx] as HTMLElement | undefined;
                if (card) {
                  el.scrollTo({ left: card.offsetLeft, behavior: 'smooth' });
                }
              };

              return (
                <>
                  {/* Top Search Bar */}
                  <div className="study-search-row">
                    <div className="study-search-bar">
                      <Search size={16} />
                      <input
                        type="search"
                        aria-label="Tìm kiếm bộ thẻ ghi nhớ hoặc thư mục"
                        placeholder="Tìm kiếm bộ thẻ ghi nhớ hoặc thư mục..."
                        value={homeSearch}
                        onChange={(e) => {
                          setHomeSearch(e.target.value);
                          setJumpActiveIndex(0);
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn-primary-sm"
                      onClick={() => setSelection({ kind: 'create' })}
                    >
                      <Plus size={14} /> Tạo bộ thẻ
                    </button>
                  </div>

                  {/* Jump back in Carousel */}
                  <div className="study-home-section">
                    <h2 className="study-section-heading">Tiếp tục học</h2>
                    {jumpDecks.length === 0 ? (
                      <div className="study-home-empty">
                        {q
                          ? `Không tìm thấy bộ thẻ nào khớp "${homeSearch}".`
                          : 'Chưa có bộ thẻ ghi nhớ nào. Bấm "Thẻ ghi nhớ" ở sidebar trái hoặc "Lưu vào thư mục" khi đọc PDF để tạo bộ thẻ đầu tiên.'}
                      </div>
                    ) : (
                      <div className="study-jump-carousel-wrap">
                        <div
                          ref={jumpTrackRef}
                          className="study-jump-track"
                          onScroll={(e) => {
                            const el = e.currentTarget;
                            const firstCard = el.children[0] as HTMLElement | undefined;
                            if (!firstCard || firstCard.offsetWidth <= 0) return;
                            const idx = Math.round(el.scrollLeft / (firstCard.offsetWidth + 16));
                            setJumpActiveIndex(Math.max(0, Math.min(jumpDecks.length - 1, idx)));
                          }}
                        >
                          {jumpDecks.map((item) => (
                            <div key={item.id} className="study-jump-card">
                              <div className="study-jump-card-body">
                                <h3 className="study-jump-title">{item.title}</h3>
                                <div className="study-jump-progress-bar" aria-label={`Tiến độ ${item.progress_pct}%`}>
                                  <div
                                    className="study-jump-progress-fill"
                                    style={{ width: `${Math.max(item.progress_pct, item.total_cards > 0 ? 4 : 0)}%` }}
                                  />
                                </div>
                                <p className="study-jump-meta">
                                  {item.progress_pct}% đã thuộc · {item.mastered_count}/{item.total_cards} thẻ
                                  {item.due_count > 0 ? ` · ${item.due_count} cần ôn` : ''}
                                </p>
                                <button
                                  type="button"
                                  className="study-jump-cta"
                                  onClick={() => setSelection({ kind: 'vocab_file', id: item.id })}
                                >
                                  Tiếp tục
                                </button>
                              </div>
                              <div className="study-jump-art" aria-hidden="true">
                                <div className="study-art-card study-art-card-back" />
                                <div className="study-art-card study-art-card-front">
                                  <span className="study-art-line short" />
                                  <span className="study-art-line" />
                                  <span className="study-art-dot" />
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>

                        {jumpDecks.length > 1 && (
                          <>
                            {jumpActiveIndex > 0 && (
                              <button
                                type="button"
                                className="study-jump-arrow prev"
                                aria-label="Bộ thẻ trước"
                                onClick={() => scrollJumpTo(jumpActiveIndex - 1)}
                              >
                                <ChevronLeft size={18} />
                              </button>
                            )}
                            {jumpActiveIndex < jumpDecks.length - 1 && (
                              <button
                                type="button"
                                className="study-jump-arrow next"
                                aria-label="Bộ thẻ tiếp theo"
                                onClick={() => scrollJumpTo(jumpActiveIndex + 1)}
                              >
                                <ChevronRight size={18} />
                              </button>
                            )}
                            <div className="study-jump-dots" role="tablist" aria-label="Chọn bộ thẻ">
                              {jumpDecks.map((d, idx) => (
                                <button
                                  key={d.id}
                                  type="button"
                                  aria-label={`Chuyển đến ${d.title}`}
                                  className={`study-jump-dot ${idx === jumpActiveIndex ? 'active' : ''}`}
                                  onClick={() => scrollJumpTo(idx)}
                                />
                              ))}
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Recents (2-column compact rows) */}
                  {filteredDecks.length > 0 && (
                    <div className="study-home-section">
                      <h2 className="study-section-heading">Gần đây</h2>
                      <div className="study-recents-list-grid">
                        {filteredDecks.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className="study-recent-row"
                            onClick={() => setSelection({ kind: 'vocab_file', id: item.id })}
                          >
                            <span className="study-recent-icon-box" aria-hidden="true">
                              <Layers size={18} />
                            </span>
                            <span className="study-recent-row-text">
                              <strong className="study-recent-row-title">{item.title}</strong>
                              <span className="study-recent-row-meta">
                                {item.total_cards} thẻ · {item.subtitle}
                                {item.last_opened_at ? ` · ${formatRelativeTime(item.last_opened_at)}` : ''}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        ) : (
        <>
        {/* Focus Learn Header (only when in /learn URL) */}
        {isLearnMode ? (
          <div className="focus-learn-header">
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => navigate(exitLearnUrl)}
              title="Thoát chế độ học tập trung"
            >
              <ArrowLeft size={15} /> Thoát
            </button>
            <div className="focus-learn-title-group">
              <strong className="focus-learn-title">{activeDeckTitle}</strong>
              {deck.length > 0 && !roundFinished && (
                <span className="focus-learn-counter">
                  Thẻ {currentIndex + 1} / {deck.length}
                </span>
              )}
            </div>
            <button
              type="button"
              className="btn-secondary-sm"
              onClick={handleShuffle}
              disabled={deck.length <= 1}
              title="Xáo trộn thứ tự thẻ"
            >
              <Shuffle size={14} /> Xáo trộn
            </button>
          </div>
        ) : (
        <>
        {/* Active Vocab File Header Banner */}
        {activeVocabFileInfo && (
          <div className="vocab-file-banner">
            <div>
              <div className="vocab-breadcrumb">
                <Folder size={13} /> {activeVocabFileInfo.folder.name} /{' '}
                <strong>{activeVocabFileInfo.file.name}</strong>
              </div>
              <div className="vocab-sync-meta">
                {activeVocabFileInfo.file.drive_file_id ? (
                  <span className="storage-badge gdrive">
                    <Cloud size={11} /> Đã lưu Google Drive ({activeVocabFileInfo.file.name}.json)
                  </span>
                ) : (
                  <span className="storage-badge local">Chưa đồng bộ Google Drive</span>
                )}
              </div>
            </div>

            <div className="vocab-banner-actions">
              {pdfDocsForImport.length > 0 && (
                <div className="import-pdf-inline">
                  <select
                    value={importDocChoice}
                    onChange={(e) => setImportDocChoice(e.target.value)}
                  >
                    <option value="">Import thẻ từ PDF...</option>
                    {pdfDocsForImport.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title} ({d.draft_count} thẻ)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-secondary-sm"
                    disabled={!importDocChoice}
                    onClick={handleImportFromPdf}
                  >
                    Import
                  </button>
                </div>
              )}
              <button
                type="button"
                className="btn-secondary-sm"
                disabled={isSyncingDrive}
                onClick={handleSyncDriveNow}
              >
                <CloudUpload size={14} />
                {isSyncingDrive ? 'Đang đồng bộ...' : 'Đồng bộ Drive'}
              </button>
            </div>
          </div>
        )}

        {/* Top Filter & Mode Controls */}
        <div className="study-topbar">
          <div className="filter-pills">
            {(
              [
                ['all', `Tất cả (${summary.total})`],
                ['due', `Cần ôn (${summary.due})`],
                ['learning', `Chưa thuộc (${summary.new_count + summary.learning})`],
                ['mastered', `Đã thuộc (${summary.mastered})`],
              ] as Array<[StudyFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`pill-btn ${filter === key ? 'active' : ''}`}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="study-toolbar-actions">
            <button
              type="button"
              className="btn-primary-sm study-enter-learn-btn"
              disabled={deck.length === 0}
              onClick={() => navigate(learnUrl)}
              title="Mở trang học tập trung với 4 mức đánh giá Quên / Khó / Tốt / Dễ"
            >
              <Play size={14} /> Vào học
            </button>

            <div className="mode-toggle-group">
              <button
                type="button"
                className={`mode-btn ${viewMode === 'flip' ? 'active' : ''}`}
                onClick={() => setViewMode('flip')}
              >
                <Layers size={13} /> Lật thẻ
              </button>
              <button
                type="button"
                className={`mode-btn ${viewMode === 'list' ? 'active' : ''}`}
                onClick={() => setViewMode('list')}
              >
                <List size={13} /> Danh sách
              </button>
            </div>

            <button
              type="button"
              className="btn-secondary-sm"
              onClick={() => {
                setCreateFeedback(null);
                setShowAddForm((v) => !v);
              }}
            >
              <Plus size={14} /> Tạo thẻ bổ sung
            </button>

            {viewMode === 'flip' && (
              <button
                type="button"
                className="btn-secondary-sm"
                onClick={handleShuffle}
                disabled={deck.length <= 1}
              >
                <Shuffle size={14} /> Xáo trộn
              </button>
            )}
          </div>
        </div>
        </>
        )}

        {/* Add Additional Flashcard Form */}
        {showAddForm && (
          <div className="study-add-card-panel">
            <div className="study-add-header">
              <h4>
                <Plus size={15} /> Thêm thẻ vào:{' '}
                <span>
                  {activeVocabFileInfo
                    ? `${activeVocabFileInfo.folder.name} / ${activeVocabFileInfo.file.name} (tự động lưu Google Drive)`
                    : selection.kind === 'doc'
                      ? recentDocs.find((d) => d.id === selection.id)?.title || 'Tài liệu hiện tại'
                      : 'Bộ thẻ tự tạo'}
                </span>
              </h4>
              <button type="button" className="btn-icon" onClick={() => setShowAddForm(false)}>
                <X size={15} />
              </button>
            </div>

            <div className="study-add-grid">
              <div className="form-field study-add-def">
                <label htmlFor="study-new-term">Thuật ngữ / Cấu trúc tiếng Anh (Mặt trước)</label>
                <input
                  id="study-new-term"
                  type="text"
                  aria-label="Thuật ngữ hoặc cấu trúc tiếng Anh"
                  placeholder="VD: stipend, ubiquitous, Not only + aux + S + V..."
                  value={newTerm}
                  onChange={(e) => setNewTerm(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="form-field study-add-def">
                <label htmlFor="study-new-def">Nghĩa tiếng Việt / Giải thích / Ví dụ (Mặt sau)</label>
                <textarea
                  id="study-new-def"
                  rows={2}
                  aria-label="Nghĩa tiếng Việt hoặc giải thích"
                  placeholder="VD: tiền trợ cấp / phụ cấp hàng tháng"
                  value={newDef}
                  onChange={(e) => setNewDef(e.target.value)}
                />
              </div>
            </div>

            {createFeedback && <div className="study-add-feedback">{createFeedback}</div>}

            <div className="study-add-actions">
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={() => setShowAddForm(false)}
              >
                Đóng
              </button>
              <button
                type="button"
                className="btn-secondary-sm"
                disabled={!newTerm.trim() || !newDef.trim() || isCreatingCard}
                onClick={() => handleSubmitNewCard(true)}
              >
                Lưu & Tạo tiếp
              </button>
              <button
                type="button"
                className="btn-primary-sm"
                disabled={!newTerm.trim() || !newDef.trim() || isCreatingCard}
                onClick={() => handleSubmitNewCard(false)}
              >
                {isCreatingCard ? 'Đang lưu...' : 'Lưu thẻ'}
              </button>
            </div>
          </div>
        )}

        {/* Main Content: Loading / Empty / List / Flip */}
        {isLoading ? (
          <div className="study-empty-card">Đang tải bộ thẻ ôn tập...</div>
        ) : deck.length === 0 ? (
          <div className="study-empty-card">
            <BookOpen size={28} className="study-empty-icon" />
            <h3>
              {summary.total === 0
                ? 'Chưa có thẻ từ vựng nào trong mục này'
                : 'Tuyệt vời! Bạn đã ôn xong hết các thẻ trong mục lọc này'}
            </h3>
            <p>
              {summary.total === 0
                ? 'Bấm "+ Tạo thẻ bổ sung" để thêm từ vựng mới (tự động lưu Google Drive nếu đang mở File từ vựng), hoặc import thẻ từ PDF.'
                : 'Chuyển sang bộ lọc "Tất cả" để ôn tập thêm.'}
            </p>
            <div className="hero-cta-row">
              <button
                type="button"
                className="btn-primary-sm"
                onClick={() => setShowAddForm(true)}
              >
                <Plus size={14} /> Tạo thẻ mới ngay
              </button>
              {summary.total > 0 && filter !== 'all' ? (
                <button type="button" className="btn-secondary-sm" onClick={() => setFilter('all')}>
                  Ôn toàn bộ {summary.total} thẻ
                </button>
              ) : (
                <button type="button" className="btn-secondary-sm" onClick={onGoToReview}>
                  Mở bảng Review
                </button>
              )}
            </div>
          </div>
        ) : viewMode === 'list' ? (
          <div className="vocab-list-table-card">
            <table className="review-table">
              <thead>
                <tr>
                  <th style={{ width: '32%' }}>Từ vựng / Cấu trúc</th>
                  <th>Nghĩa / Giải thích</th>
                  <th style={{ width: '110px' }}>Phát âm</th>
                  <th style={{ width: '95px' }}>Trạng thái</th>
                  {selection.kind === 'vocab_file' && <th style={{ width: '48px' }}></th>}
                </tr>
              </thead>
              <tbody>
                {deck.map((card) => (
                  <tr key={card.id}>
                    <td>
                      <strong>{card.term}</strong>
                    </td>
                    <td style={{ whiteSpace: 'pre-wrap' }}>{card.definition}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <button
                          type="button"
                          className="audio-accent-btn uk"
                          onClick={(e) => playWordAudio(card.term, 'uk', e)}
                        >
                          UK
                        </button>
                        <button
                          type="button"
                          className="audio-accent-btn us"
                          onClick={(e) => playWordAudio(card.term, 'us', e)}
                        >
                          US
                        </button>
                      </div>
                    </td>
                    <td>
                      <span className={`mastery-pill ${card.mastery_level}`}>
                        {MASTERY_LABELS[card.mastery_level]}
                      </span>
                    </td>
                    {selection.kind === 'vocab_file' && (
                      <td className="td-center">
                        <button
                          type="button"
                          className="icon-danger-btn"
                          title="Xóa thẻ khỏi file này"
                          onClick={() => handleRemoveCardFromFile(card.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : roundFinished ? (
          <div className="study-summary-card">
            <CheckCircle2 size={42} className="summary-check-icon" />
            <h2>Hoàn thành vòng ôn tập!</h2>
            <p className="summary-score">
              Bạn đã nhớ{' '}
              <strong>
                {knownIds.length} / {deck.length}
              </strong>{' '}
              thẻ ({Math.round((knownIds.length / deck.length) * 100)}%)
            </p>
            <div className="summary-metrics-row">
              <div className="metric-box good">
                <span>Đã nhớ</span>
                <strong>{knownIds.length}</strong>
              </div>
              <div className="metric-box again">
                <span>Cần ôn lại</span>
                <strong>{missedIds.length}</strong>
              </div>
              <div className="metric-box total">
                <span>Đã thuộc toàn bộ</span>
                <strong>
                  {summary.mastered} / {summary.total}
                </strong>
              </div>
            </div>
            <div className="hero-cta-row">
              {missedIds.length > 0 && (
                <button type="button" className="btn-primary-lg" onClick={handleRetryMissed}>
                  <RotateCcw size={16} /> Ôn lại {missedIds.length} thẻ chưa thuộc
                </button>
              )}
              <button
                type="button"
                className="btn-secondary-lg"
                onClick={() => loadDeck(selection, filter)}
              >
                Học lại vòng mới
              </button>
            </div>
          </div>
        ) : currentCard ? (
          <div className="study-stage">
            <div className="study-progress-wrap">
              <div className="study-progress-meta">
                <span>
                  Thẻ <strong>{currentIndex + 1}</strong> / {deck.length}
                </span>
                <span className={`mastery-pill ${currentCard.mastery_level}`}>
                  {MASTERY_LABELS[currentCard.mastery_level] || currentCard.mastery_level}
                </span>
                {isLearnMode && (
                  <span className="round-mini-stats">
                    Nhớ: <strong>{knownIds.length}</strong> · Ôn lại:{' '}
                    <strong>{missedIds.length}</strong>
                  </span>
                )}
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{ transform: `scaleX(${progressPct / 100})` }}
                />
              </div>
            </div>

            <div className={`flashcard-scene ${isLearnMode ? 'focus-learn-card' : 'preview-compact'} ${isFlipped ? 'is-flipped' : ''}`}>
              <div className="flashcard-inner">
                <div className="flashcard-face flashcard-front">
                  <div className="card-face-header">
                    <span className="face-label">
                      {reverseDirection ? 'ĐỊNH NGHĨA (Mặt trước)' : 'THUẬT NGỮ (Mặt trước)'}
                    </span>
                    <div className="card-face-meta">
                      <span className={`type-badge ${currentCard.source_type}`}>
                        {currentCard.source_type}
                      </span>
                      {currentCard.page_number !== null && (
                        <button
                          type="button"
                          className="page-jump-pill"
                          onClick={() =>
                            onJumpToPdfPage(currentCard.document_id, currentCard.page_number!)
                          }
                        >
                          <BookOpen size={11} /> Tr. {currentCard.page_number}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="card-main-content">
                    <button
                      type="button"
                      className="flashcard-flip-trigger"
                      aria-label="Lật thẻ xem đáp án"
                      onClick={() => setIsFlipped((f) => !f)}
                    >
                      <div className="card-primary-text">
                        {reverseDirection ? currentCard.definition : currentCard.term}
                      </div>
                    </button>
                    {!reverseDirection && renderAudioControls()}
                  </div>

                  <div className="card-face-footer">
                    Nhấn <strong>Space</strong> hoặc chạm vào từ để lật xem đáp án
                  </div>
                </div>

                <div className="flashcard-face flashcard-back">
                  <div className="card-face-header">
                    <span className="face-label">
                      {reverseDirection ? 'THUẬT NGỮ (Đáp án)' : 'ĐỊNH NGHĨA (Đáp án)'}
                    </span>
                    <div className="card-face-meta">
                      {currentCard.page_number !== null && (
                        <button
                          type="button"
                          className="page-jump-pill"
                          onClick={() =>
                            onJumpToPdfPage(currentCard.document_id, currentCard.page_number!)
                          }
                        >
                          <BookOpen size={11} /> Mở trang {currentCard.page_number}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="card-main-content">
                    <button
                      type="button"
                      className="flashcard-flip-trigger"
                      aria-label="Lật lại mặt trước"
                      onClick={() => setIsFlipped((f) => !f)}
                    >
                      <div className="card-answer-text">
                        {reverseDirection ? currentCard.term : currentCard.definition}
                      </div>
                    </button>
                    {reverseDirection && renderAudioControls()}
                    {currentCard.context_text && (
                      <div className="card-context-wrap">
                        {!showContext ? (
                          <button
                            type="button"
                            className="btn-ghost-sm"
                            onClick={() => setShowContext(true)}
                          >
                            <Eye size={14} /> Xem câu ngữ cảnh gốc trên PDF
                          </button>
                        ) : (
                          <div className="card-context-box">
                            <strong>Ngữ cảnh PDF:</strong> “{currentCard.context_text}”
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="card-face-footer">
                    {isLearnMode ? (
                      <>
                        Chọn mức độ ghi nhớ bên dưới (phím tắt <strong>1 – 4</strong>)
                      </>
                    ) : (
                      <>
                        Nhấn <strong>Space</strong> hoặc chạm vào thẻ để lật lại
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="study-controls-area">
              {isLearnMode ? (
                <>
                  <div className="srs-rating-grid">
                    <button
                      type="button"
                      className="srs-btn again"
                      disabled={isSubmitting}
                      onClick={() => handleRate('again')}
                    >
                      <span className="srs-key">1</span>
                      <strong>Quên</strong>
                      <small>Ôn lại ngay</small>
                    </button>
                    <button
                      type="button"
                      className="srs-btn hard"
                      disabled={isSubmitting}
                      onClick={() => handleRate('hard')}
                    >
                      <span className="srs-key">2</span>
                      <strong>Khó</strong>
                      <small>1 ngày</small>
                    </button>
                    <button
                      type="button"
                      className="srs-btn good"
                      disabled={isSubmitting}
                      onClick={() => handleRate('good')}
                    >
                      <span className="srs-key">3</span>
                      <strong>Tốt</strong>
                      <small>{currentCard.repetitions === 0 ? '1 ngày' : '3+ ngày'}</small>
                    </button>
                    <button
                      type="button"
                      className="srs-btn easy"
                      disabled={isSubmitting}
                      onClick={() => handleRate('easy')}
                    >
                      <span className="srs-key">4</span>
                      <strong>Dễ</strong>
                      <small>4+ ngày</small>
                    </button>
                  </div>
                  <div className="study-nav-row focus-nav-row">
                    <button
                      type="button"
                      className="btn-ghost-sm"
                      disabled={currentIndex === 0}
                      onClick={() => {
                        setCurrentIndex((i) => Math.max(0, i - 1));
                        setIsFlipped(false);
                        setShowContext(false);
                      }}
                    >
                      <ArrowLeft size={14} /> Thẻ trước
                    </button>
                    <button
                      type="button"
                      className="btn-secondary-sm"
                      onClick={() => setIsFlipped((f) => !f)}
                    >
                      {isFlipped ? 'Xem mặt trước (Space)' : 'Lật xem đáp án (Space)'}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost-sm"
                      disabled={currentIndex + 1 >= deck.length}
                      onClick={() => {
                        setCurrentIndex((i) => Math.min(deck.length - 1, i + 1));
                        setIsFlipped(false);
                        setShowContext(false);
                      }}
                    >
                      Thẻ sau <ArrowRight size={14} />
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="study-nav-row">
                    <button
                      type="button"
                      className="btn-secondary-sm"
                      disabled={currentIndex === 0}
                      onClick={() => {
                        setCurrentIndex((i) => Math.max(0, i - 1));
                        setIsFlipped(false);
                        setShowContext(false);
                      }}
                    >
                      <ArrowLeft size={15} /> Thẻ trước
                    </button>
                    <button
                      type="button"
                      className="btn-secondary-sm"
                      onClick={() => setIsFlipped((f) => !f)}
                    >
                      {isFlipped ? 'Lật mặt trước (Space)' : 'Lật xem đáp án (Space)'}
                    </button>
                    <button
                      type="button"
                      className="btn-secondary-sm"
                      disabled={currentIndex + 1 >= deck.length}
                      onClick={() => {
                        setCurrentIndex((i) => Math.min(deck.length - 1, i + 1));
                        setIsFlipped(false);
                        setShowContext(false);
                      }}
                    >
                      Thẻ sau <ArrowRight size={15} />
                    </button>
                  </div>
                  <div className="study-enter-learn-cta-wrap">
                    <button
                      type="button"
                      className="btn-primary-sm study-enter-learn-cta"
                      disabled={deck.length === 0}
                      onClick={() => navigate(learnUrl)}
                    >
                      <Play size={15} /> Vào học ({deck.length} thẻ)
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        ) : null}
        </>
        )}
      </section>
    </div>
  );
};
