import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  ChevronDown,
  History,
  ImagePlus,
  Loader2,
  Maximize2,
  Mic,
  Minimize2,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { useTralo } from '../../store/TraloContext';
import {
  MOODS,
  NOTEBOOKS,
  type EntryDraft,
  type MediaAsset,
  type Mood,
  type Notebook,
  type Template,
} from '../../types';
import {
  formatDateMedium,
  formatStopwatch,
  formatTime,
} from '../../lib/dates';
import { useNow } from '../../lib/hooks';
import { compressImage, pickAudioMimeType } from '../../lib/media';
import { pickPromptIndex, SMART_PROMPTS, TEMPLATES } from '../../lib/prompts';
import { cn, countWords, parseTagInput, uid } from '../../lib/utils';
import { Button, IconButton } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';

const MAX_IMAGES = 8;
const AUTOSAVE_DELAY_MS = 650;

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

interface SpeechAlternativeLike {
  transcript: string;
}

interface SpeechResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechAlternativeLike;
}

interface SpeechResultListLike {
  readonly length: number;
  [index: number]: SpeechResultLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: SpeechResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface SpeechWindow extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

function isBlankDraft(draft: EntryDraft): boolean {
  return (
    !draft.title.trim() &&
    !draft.body.trim() &&
    !draft.transcript.trim() &&
    draft.tags.length === 0 &&
    draft.imageIds.length === 0 &&
    !draft.voiceId
  );
}

export function EntryEditor() {
  const {
    editorTarget,
    entries,
    mediaUrls,
    saveEntryDraft,
    deleteEntry,
    addMediaAsset,
    removeMediaAsset,
    closeEditor,
    registerDraftFlush,
    showToast,
  } = useTralo();

  /* ------------------------- initial draft ------------------------- */

  const existingEntry = editorTarget?.entryId
    ? entries.find((entry) => entry.id === editorTarget.entryId)
    : undefined;

  const initialDraftRef = useRef<EntryDraft | null>(null);
  if (!initialDraftRef.current) {
    if (existingEntry) {
      initialDraftRef.current = {
        id: existingEntry.id,
        createdAt: existingEntry.createdAt,
        notebook: existingEntry.notebook,
        mood: existingEntry.mood,
        title: existingEntry.title,
        body: existingEntry.body,
        tags: [...existingEntry.tags],
        transcript: existingEntry.transcript,
        imageIds: [...existingEntry.imageIds],
        voiceId: existingEntry.voiceId,
        linkedTrackerId: existingEntry.linkedTrackerId,
        linkedSlipId: existingEntry.linkedSlipId,
      };
    } else {
      initialDraftRef.current = {
        id: uid('ent'),
        createdAt: new Date().toISOString(),
        notebook: editorTarget?.notebook ?? 'Daily Log',
        mood: null,
        title: '',
        body: '',
        tags: [],
        transcript: '',
        imageIds: [],
        voiceId: null,
      };
    }
  }

  const [draft, setDraft] = useState<EntryDraft>(initialDraftRef.current);
  const draftRef = useRef<EntryDraft>(draft);
  draftRef.current = draft;

  const [isExisting, setIsExisting] = useState<boolean>(Boolean(existingEntry));
  const isExistingRef = useRef<boolean>(Boolean(existingEntry));
  const [zen, setZen] = useState<boolean>(Boolean(editorTarget?.startInZen));
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  /* ----------------------------- tags ------------------------------ */

  const [tagInput, setTagInput] = useState('');
  const tagInputRef = useRef('');

  /* --------------------------- autosave ---------------------------- */

  const mountedRef = useRef(true);
  const dirtyRef = useRef(false);
  const pendingTimerRef = useRef<number | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());

  const persistDraft = useCallback((): Promise<void> => {
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }

    // Fold any half-typed tag into the entry before saving.
    const extraTags = parseTagInput(tagInputRef.current);
    let snapshot = draftRef.current;
    const hadTagToCommit = extraTags.length > 0;
    if (hadTagToCommit) {
      snapshot = { ...snapshot, tags: Array.from(new Set([...snapshot.tags, ...extraTags])) };
      draftRef.current = snapshot;
      tagInputRef.current = '';
      if (mountedRef.current) {
        setDraft(snapshot);
        setTagInput('');
      }
    }

    if (!isExistingRef.current && isBlankDraft(snapshot)) {
      dirtyRef.current = false;
      if (mountedRef.current) setSaveState('idle');
      return saveChainRef.current;
    }
    if (!dirtyRef.current && !hadTagToCommit) return saveChainRef.current;

    dirtyRef.current = false;
    if (mountedRef.current) setSaveState('saving');

    const task = saveChainRef.current
      .catch(() => {})
      .then(async () => {
        await saveEntryDraft(snapshot);
        if (!isExistingRef.current) {
          isExistingRef.current = true;
          if (mountedRef.current) setIsExisting(true);
        }
        if (mountedRef.current) {
          setSaveError(null);
          if (!dirtyRef.current && pendingTimerRef.current === null) setSaveState('saved');
        }
      })
      .catch((error: unknown) => {
        dirtyRef.current = true;
        if (mountedRef.current) {
          setSaveState('error');
          setSaveError(error instanceof Error ? error.message : 'Could not save this entry to this device.');
        }
        throw error;
      });

    saveChainRef.current = task.catch(() => {});
    return task;
  }, [saveEntryDraft]);

  const scheduleAutosave = useCallback(() => {
    if (pendingTimerRef.current !== null) window.clearTimeout(pendingTimerRef.current);
    pendingTimerRef.current = window.setTimeout(() => {
      pendingTimerRef.current = null;
      void persistDraft().catch(() => {});
    }, AUTOSAVE_DELAY_MS);
  }, [persistDraft]);

  const updateDraft = useCallback(
    (patch: Partial<EntryDraft>) => {
      const next = { ...draftRef.current, ...patch };
      draftRef.current = next;
      dirtyRef.current = true;
      if (mountedRef.current) {
        setDraft(next);
        setSaveState('saving');
      }
      scheduleAutosave();
    },
    [scheduleAutosave],
  );

  useEffect(() => {
    registerDraftFlush(async () => {
      await persistDraft();
    });
    return () => registerDraftFlush(null);
  }, [persistDraft, registerDraftFlush]);

  /* ----------------------------- tags ------------------------------ */

  const commitTagInput = useCallback(() => {
    const raw = tagInputRef.current;
    if (!raw.trim()) return;
    const tags = parseTagInput(raw);
    tagInputRef.current = '';
    setTagInput('');
    if (tags.length === 0) return;
    const current = draftRef.current;
    const merged = Array.from(new Set([...current.tags, ...tags]));
    if (merged.length !== current.tags.length) updateDraft({ tags: merged });
  }, [updateDraft]);

  const removeTag = (tag: string) => {
    updateDraft({ tags: draftRef.current.tags.filter((item) => item !== tag) });
  };

  const handleTagKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' || event.key === ',' || event.key === ' ') {
      if (tagInputRef.current.trim()) {
        event.preventDefault();
        commitTagInput();
      } else if (event.key === ',') {
        event.preventDefault();
      }
    } else if (event.key === 'Backspace' && tagInputRef.current === '') {
      const current = draftRef.current.tags;
      if (current.length > 0) updateDraft({ tags: current.slice(0, -1) });
    }
  };

  /* --------------------- prompts and templates --------------------- */

  const [promptIndex, setPromptIndex] = useState<number>(() => Math.floor(Math.random() * SMART_PROMPTS.length));
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [pendingTemplate, setPendingTemplate] = useState<Template | null>(null);

  const insertPrompt = () => {
    const prompt = SMART_PROMPTS[promptIndex] ?? SMART_PROMPTS[0];
    const current = draftRef.current.body;
    const nextBody = current.trim() ? `${current.replace(/\s+$/, '')}\n\n${prompt}\n\n` : `${prompt}\n\n`;
    updateDraft({ body: nextBody });
    window.requestAnimationFrame(() => {
      const element = bodyRef.current;
      if (element) {
        element.focus();
        element.setSelectionRange(nextBody.length, nextBody.length);
      }
    });
  };

  const applyTemplate = (template: Template) => {
    updateDraft({
      title: template.title,
      notebook: template.notebook,
      mood: template.mood,
      body: template.body,
    });
    setTemplatesOpen(false);
    setPendingTemplate(null);
  };

  const requestTemplate = (template: Template) => {
    if (draftRef.current.body.trim()) setPendingTemplate(template);
    else applyTemplate(template);
  };

  /* ----------------------------- photos ---------------------------- */

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const [compressingCount, setCompressingCount] = useState(0);
  const compressingRef = useRef(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [lightboxId, setLightboxId] = useState<string | null>(null);

  const handleImageFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((file) => file.type.startsWith('image/'));
    if (files.length === 0) {
      setMediaError('Only image files can be attached.');
      return;
    }
    setMediaError(null);
    const remaining = Math.max(0, MAX_IMAGES - draftRef.current.imageIds.length - compressingRef.current);
    if (remaining === 0) {
      setMediaError(`You can attach up to ${MAX_IMAGES} photos to one entry.`);
      return;
    }
    const accepted = files.slice(0, remaining);
    if (files.length > remaining) {
      setMediaError(`Only ${remaining} more photo${remaining === 1 ? '' : 's'} could be added (limit ${MAX_IMAGES}).`);
    }
    compressingRef.current += accepted.length;
    if (mountedRef.current) setCompressingCount(compressingRef.current);

    let failures = 0;
    for (const file of accepted) {
      try {
        const compressed = await compressImage(file);
        const asset: MediaAsset = {
          id: uid('img'),
          entryId: draftRef.current.id,
          kind: 'image',
          mime: 'image/jpeg',
          blob: compressed.blob,
          width: compressed.width,
          height: compressed.height,
          createdAt: new Date().toISOString(),
        };
        await addMediaAsset(asset);
        if (mountedRef.current) updateDraft({ imageIds: [...draftRef.current.imageIds, asset.id] });
      } catch {
        failures += 1;
      }
      compressingRef.current = Math.max(0, compressingRef.current - 1);
      if (mountedRef.current) setCompressingCount(compressingRef.current);
    }

    if (failures > 0 && mountedRef.current) {
      setMediaError(
        failures === accepted.length
          ? 'Those photos could not be read. Try JPEG or PNG files.'
          : `${failures} photo${failures === 1 ? '' : 's'} could not be read and ${failures === 1 ? 'was' : 'were'} skipped.`,
      );
    }
  };

  const handleFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (files && files.length > 0) void handleImageFiles(files);
    event.target.value = '';
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (event.dataTransfer?.files?.length) void handleImageFiles(event.dataTransfer.files);
  };

  const removeImage = async (id: string) => {
    try {
      await removeMediaAsset(id);
    } catch {
      setMediaError('Could not remove that photo. Try again.');
      return;
    }
    updateDraft({ imageIds: draftRef.current.imageIds.filter((item) => item !== id) });
  };

  /* ----------------------------- voice ----------------------------- */

  const [recording, setRecording] = useState(false);
  const [finalizingAudio, setFinalizingAudio] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const recordingRef = useRef(false);
  const recordStartedAtRef = useRef(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioMimeRef = useRef('');
  const discardRecordingRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speechFinalRef = useRef('');
  const speechInterimRef = useRef('');

  const recordingNow = useNow(250, recording);
  const recordingMs = recording ? Math.max(0, recordingNow - recordStartedAtRef.current) : 0;

  const speechSupported = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const speechWindow = window as SpeechWindow;
    return Boolean(speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition);
  }, []);

  const stopStreamTracks = () => {
    const stream = streamRef.current;
    streamRef.current = null;
    if (!stream) return;
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Track may already be stopped.
      }
    }
  };

  const finalizeRecording = async (fallbackMime: string) => {
    stopStreamTracks();
    const chunks = audioChunksRef.current;
    audioChunksRef.current = [];
    const durationSec = Math.max(0, (Date.now() - recordStartedAtRef.current) / 1000);
    const finalTranscript = `${speechFinalRef.current} ${speechInterimRef.current}`.replace(/\s+/g, ' ').trim();

    try {
      if (discardRecordingRef.current) {
        if (mountedRef.current) setLiveTranscript('');
        return;
      }
      if (chunks.length === 0) {
        if (mountedRef.current) setVoiceError('No audio was captured. Try recording again.');
        return;
      }
      const mime = audioMimeRef.current || fallbackMime || 'audio/webm';
      const blob = new Blob(chunks, { type: mime });
      if (blob.size < 64) {
        if (mountedRef.current) setVoiceError('No audio was captured. Try recording again.');
        return;
      }
      const oldVoiceId = draftRef.current.voiceId;
      const assetId = uid('aud');
      await addMediaAsset({
        id: assetId,
        entryId: draftRef.current.id,
        kind: 'audio',
        mime,
        blob,
        durationSec,
        createdAt: new Date().toISOString(),
      });
      if (oldVoiceId && oldVoiceId !== assetId) {
        try {
          await removeMediaAsset(oldVoiceId);
        } catch {
          // The replacement is saved; an orphaned old clip is harmless.
        }
      }
      if (mountedRef.current) setLiveTranscript(finalTranscript);
      updateDraft(finalTranscript ? { voiceId: assetId, transcript: finalTranscript } : { voiceId: assetId });
    } catch {
      if (mountedRef.current) setVoiceError('The recording could not be saved to this device.');
    } finally {
      if (mountedRef.current) setFinalizingAudio(false);
    }
  };

  const startRecording = async () => {
    if (recordingRef.current) return;
    setVoiceError(null);
    setSpeechNotice(null);
    setLiveTranscript('');
    speechFinalRef.current = '';
    speechInterimRef.current = '';

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceError('Audio recording is not supported in this browser.');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      setVoiceError(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Microphone access was denied. Allow microphone access in your browser settings and try again.'
          : name === 'NotFoundError'
            ? 'No microphone was found on this device.'
            : 'Could not start recording. Check microphone permissions and try again.',
      );
      return;
    }

    const chosenMime = pickAudioMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch {
        for (const track of stream.getTracks()) track.stop();
        setVoiceError('Audio recording is not supported in this browser.');
        return;
      }
    }

    const mime = recorder.mimeType || chosenMime || 'audio/webm';
    streamRef.current = stream;
    recorderRef.current = recorder;
    audioMimeRef.current = mime;
    audioChunksRef.current = [];
    discardRecordingRef.current = false;

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) audioChunksRef.current.push(event.data);
    };
    recorder.onerror = () => {
      if (mountedRef.current) setVoiceError('Recording was interrupted. Try again.');
    };
    recorder.onstop = () => {
      recorderRef.current = null;
      void finalizeRecording(mime);
    };

    recordStartedAtRef.current = Date.now();
    recordingRef.current = true;
    setRecording(true);
    try {
      recorder.start(250);
    } catch {
      recordingRef.current = false;
      setRecording(false);
      recorderRef.current = null;
      stopStreamTracks();
      setVoiceError('Could not start recording on this device.');
      return;
    }

    const speechWindow = window as SpeechWindow;
    const SpeechCtor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!SpeechCtor) {
      setSpeechNotice('Live transcription is not supported in this browser. Your recording will still be saved.');
      return;
    }
    try {
      const recognition = new SpeechCtor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = navigator.language || 'en-US';
      recognition.onresult = (event) => {
        let finalChunk = '';
        let interim = '';
        for (let index = event.resultIndex; index < event.results.length; index++) {
          const result = event.results[index];
          const text = result[0]?.transcript ?? '';
          if (result.isFinal) finalChunk += ` ${text}`;
          else interim += ` ${text}`;
        }
        if (finalChunk.trim()) {
          speechFinalRef.current = `${speechFinalRef.current} ${finalChunk}`.replace(/\s+/g, ' ').trim();
        }
        speechInterimRef.current = interim.replace(/\s+/g, ' ').trim();
        if (mountedRef.current) {
          setLiveTranscript(`${speechFinalRef.current} ${speechInterimRef.current}`.replace(/\s+/g, ' ').trim());
        }
      };
      recognition.onerror = (event) => {
        if (!mountedRef.current) return;
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setSpeechNotice('Live transcription was blocked by the browser. Your audio will still be saved.');
        } else if (event.error === 'network') {
          setSpeechNotice('Live transcription needs a network connection in this browser. Your audio will still be saved.');
        } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
          setSpeechNotice('Live transcription stopped early. Your audio will still be saved.');
        }
      };
      recognition.onend = () => {
        if (recognitionRef.current !== recognition) return;
        if (recordingRef.current) {
          try {
            recognition.start();
          } catch {
            recognitionRef.current = null;
            if (mountedRef.current) setSpeechNotice('Live transcription stopped early. Your audio will still be saved.');
          }
        } else {
          recognitionRef.current = null;
        }
      };
      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setSpeechNotice('Live transcription could not start. Your audio will still be saved.');
    }
  };

  const stopRecording = (discard = false) => {
    discardRecordingRef.current = discard;
    recordingRef.current = false;
    setRecording(false);
    if (discard) setLiveTranscript('');

    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) {
      try {
        recognition.stop();
      } catch {
        // Recognition may already be stopped.
      }
    }

    const recorder = recorderRef.current;
    recorderRef.current = null;
    let stopping = false;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
        stopping = true;
      } catch {
        stopping = false;
      }
    }
    if (!stopping) {
      stopStreamTracks();
      if (!discard && mountedRef.current) setFinalizingAudio(false);
    } else if (!discard && mountedRef.current) {
      setFinalizingAudio(true);
    }
  };

  const removeVoiceNote = async () => {
    const id = draftRef.current.voiceId;
    if (!id) return;
    try {
      await removeMediaAsset(id);
    } catch {
      // If the row is already gone, clearing the reference is still correct.
    }
    updateDraft({ voiceId: null });
  };

  /* ----------------------- close / delete / zen --------------------- */

  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleClose = async () => {
    if (recordingRef.current) stopRecording(true);
    if (compressingRef.current > 0) {
      showToast('Still optimizing your photo. Try again in a moment.');
      return;
    }
    try {
      await persistDraft();
    } catch {
      // The inline error state explains what happened; keep the editor open.
      return;
    }
    closeEditor();
  };

  const handleDelete = async () => {
    if (recordingRef.current) stopRecording(true);
    try {
      await deleteEntry(draftRef.current.id);
      setConfirmDelete(false);
      closeEditor();
    } catch {
      showToast('Could not delete that entry. Try again.', 'danger');
    }
  };

  /* ----------------------------- effects --------------------------- */

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
      recordingRef.current = false;
      discardRecordingRef.current = true;
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      if (recognition) {
        try {
          recognition.abort();
        } catch {
          // Ignore cleanup failures.
        }
      }
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore cleanup failures.
        }
      }
      const stream = streamRef.current;
      streamRef.current = null;
      if (stream) {
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {
            // Track already stopped.
          }
        }
      }
    };
  }, []);

  // Keep the underlying app from scrolling while the editor overlay is open.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  // Auto-grow the body textarea so the outer panel is the only scroll container.
  useEffect(() => {
    const element = bodyRef.current;
    if (!element) return;
    element.style.height = 'auto';
    const minimum = zen ? 320 : 240;
    element.style.height = `${Math.max(element.scrollHeight, minimum)}px`;
  }, [draft.body, zen]);

  // Escape leaves Zen mode or closes the photo lightbox. Sheets handle their own Escape first.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (lightboxId) {
        setLightboxId(null);
        return;
      }
      if (zen) {
        event.preventDefault();
        setZen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zen, lightboxId]);

  /* ------------------------------ render --------------------------- */

  const words = countWords(draft.body);
  const statusLabel =
    saveState === 'saving'
      ? 'Saving…'
      : saveState === 'error'
        ? 'Not saved'
        : saveState === 'saved' || isExisting
          ? 'Saved'
          : 'Draft';

  if (zen) {
    return (
      <div
        className="animate-fade-in fixed inset-0 z-50 flex flex-col bg-canvas"
        role="dialog"
        aria-modal="true"
        aria-label="Zen writing mode"
      >
        <button
          type="button"
          onClick={() => setZen(false)}
          aria-label="Exit Zen mode"
          title="Exit Zen mode (Esc)"
          className="tap fixed right-4 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface/80 text-muted backdrop-blur-md hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
          style={{ top: 'calc(env(safe-area-inset-top, 0px) + 12px)' }}
        >
          <Minimize2 size={17} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div
            className="mx-auto w-full max-w-2xl px-5 sm:px-6"
            style={{
              paddingTop: 'calc(env(safe-area-inset-top, 0px) + 64px)',
              paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 96px)',
            }}
          >
            <div className="rounded-lg focus-within:ring-1 focus-within:ring-accent/60">
              <input
                ref={titleRef}
                type="text"
                value={draft.title}
                onChange={(event) => updateDraft({ title: event.target.value })}
                placeholder="Entry title"
                aria-label="Entry title"
                autoComplete="off"
                className="w-full bg-transparent text-[28px] font-bold leading-tight tracking-[-0.02em] text-ink outline-none placeholder:text-subtle sm:text-[32px]"
              />
            </div>
            <div className="mt-5 rounded-lg focus-within:ring-1 focus-within:ring-accent/60">
              <textarea
                ref={bodyRef}
                value={draft.body}
                onChange={(event) => updateDraft({ body: event.target.value })}
                placeholder="Keep writing…"
                aria-label="Entry body"
                className="editor-prose min-h-[320px] w-full resize-none overflow-hidden bg-transparent text-ink outline-none placeholder:text-subtle sm:text-[17px]"
              />
            </div>
            {saveState === 'error' ? (
              <p role="alert" className="mt-4 text-xs leading-5 text-danger">
                {saveError ?? 'Could not save. Your text is still here — try again in a moment.'}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const lightboxUrl = lightboxId ? mediaUrls[lightboxId] : undefined;

  return (
    <div
      className="animate-fade-in fixed inset-0 z-50 flex flex-col bg-canvas"
      role="dialog"
      aria-modal="true"
      aria-label={isExisting ? 'Edit journal entry' : 'New journal entry'}
    >
      {/* Editor top bar */}
      <header className="shrink-0 border-b border-line bg-canvas/95 backdrop-blur-md">
        <div className="safe-top">
          <div className="mx-auto flex h-14 max-w-2xl items-center justify-between gap-2 px-3 sm:px-6">
            <div className="flex min-w-0 items-center gap-1">
              <IconButton label="Close editor" onClick={() => void handleClose()}>
                <X size={19} strokeWidth={1.5} />
              </IconButton>
              <span className="eyebrow hidden truncate sm:inline">{isExisting ? 'Edit entry' : 'New entry'}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span
                aria-live="polite"
                className={cn(
                  'mr-1 text-[11px] font-medium',
                  saveState === 'error' ? 'text-danger' : 'text-subtle',
                )}
              >
                {statusLabel}
              </span>
              <IconButton label="Enter Zen mode" onClick={() => setZen(true)}>
                <Maximize2 size={17} strokeWidth={1.5} />
              </IconButton>
              <Button
                variant="primary"
                size="sm"
                className="h-9 px-4"
                onClick={() => void handleClose()}
                disabled={compressingCount > 0}
              >
                Save
              </Button>
            </div>
          </div>
        </div>
      </header>

      {/* Scrollable writing surface */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div
          className="mx-auto w-full max-w-2xl px-4 pt-5 sm:px-6"
          style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 48px)' }}
        >
          {/* Auto metadata */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line pb-3">
            <p className="font-mono text-[11px] leading-5 text-muted">
              {formatDateMedium(draft.createdAt)} <span className="text-subtle">·</span> {formatTime(draft.createdAt)}{' '}
              <span className="text-subtle">·</span> {words} {words === 1 ? 'word' : 'words'}
            </p>
            {draft.linkedSlipId ? (
              <span className="inline-flex items-center gap-1 text-[11px] leading-5 text-muted">
                <History size={12} strokeWidth={1.5} aria-hidden="true" />
                Linked to a recovery slip
              </span>
            ) : null}
          </div>

          {saveState === 'error' ? (
            <p role="alert" className="mt-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs leading-5 text-danger">
              {saveError ?? 'Could not save this entry to this device.'} Your text is still here — free up some space and keep typing to retry.
            </p>
          ) : null}

          {/* Title */}
          <div className="mt-4 rounded-lg focus-within:ring-1 focus-within:ring-accent/60">
            <input
              ref={titleRef}
              type="text"
              value={draft.title}
              onChange={(event) => updateDraft({ title: event.target.value })}
              placeholder="Entry title"
              aria-label="Entry title"
              autoComplete="off"
              autoFocus={!isExisting}
              className="w-full bg-transparent text-2xl font-bold leading-tight tracking-[-0.02em] text-ink outline-none placeholder:text-subtle sm:text-[28px]"
            />
          </div>

          {/* Notebook + mood */}
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="relative">
              <select
                aria-label="Notebook"
                value={draft.notebook}
                onChange={(event) => updateDraft({ notebook: event.target.value as Notebook })}
                className="h-9 appearance-none rounded-lg border border-line bg-surface pl-3 pr-8 text-base text-ink transition-colors hover:border-white/15 focus:border-accent/60 focus:outline-none focus-visible:ring-1 focus-visible:ring-accent sm:text-sm"
              >
                {NOTEBOOKS.map((notebook) => (
                  <option key={notebook} value={notebook}>
                    {notebook}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={14}
                strokeWidth={1.5}
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-subtle"
                aria-hidden="true"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Mood (optional)">
              {MOODS.map((mood: Mood) => {
                const selected = draft.mood === mood;
                return (
                  <button
                    key={mood}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => updateDraft({ mood: selected ? null : mood })}
                    className={cn(
                      'tap inline-flex h-8 select-none items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]',
                      selected
                        ? 'border-accent/60 bg-accent/10 text-accent'
                        : 'border-line bg-surface text-muted hover:border-white/15 hover:text-ink',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: selected ? '#E5B94C' : '#6B7280' }}
                    />
                    {mood}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Writing tools */}
          <div className="mt-4 rounded-xl border border-line bg-surface">
            <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
              <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
                <Sparkles size={14} strokeWidth={1.5} aria-hidden="true" />
                Writing tools
              </p>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setTemplatesOpen((value) => !value)}
                  aria-expanded={templatesOpen}
                  className="tap inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted transition-colors hover:bg-white/5 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
                >
                  Templates
                  <ChevronDown
                    size={13}
                    strokeWidth={1.5}
                    aria-hidden="true"
                    className={cn('transition-transform duration-150', templatesOpen && 'rotate-180')}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => setPromptIndex((previous) => pickPromptIndex(previous))}
                  className="tap inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted transition-colors hover:bg-white/5 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
                >
                  <RefreshCw size={12} strokeWidth={1.5} aria-hidden="true" />
                  Next prompt
                </button>
              </div>
            </div>

            <div className="px-3 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="eyebrow">Prompt</p>
                  <p className="mt-1 text-sm leading-6 text-ink">{SMART_PROMPTS[promptIndex]}</p>
                </div>
                <Button variant="secondary" size="sm" onClick={insertPrompt} className="h-8 shrink-0 px-2.5 text-xs">
                  <Wand2 size={13} strokeWidth={1.5} aria-hidden="true" />
                  Insert
                </Button>
              </div>

              {templatesOpen ? (
                <div className="animate-fade-in mt-3 grid gap-1 border-t border-line pt-2 sm:grid-cols-2">
                  {TEMPLATES.map((template) => (
                    <button
                      key={template.id}
                      type="button"
                      onClick={() => requestTemplate(template)}
                      className="tap flex flex-col items-start gap-0.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
                    >
                      <span className="text-sm font-medium leading-5 text-ink">{template.name}</span>
                      <span className="text-xs leading-5 text-subtle">{template.description}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          {/* Body */}
          <div className="mt-4 rounded-lg focus-within:ring-1 focus-within:ring-accent/60">
            <textarea
              ref={bodyRef}
              value={draft.body}
              onChange={(event) => updateDraft({ body: event.target.value })}
              placeholder="Write what happened, what you noticed, what you want to keep…"
              aria-label="Entry body"
              className="editor-prose min-h-[240px] w-full resize-none overflow-hidden bg-transparent text-ink outline-none placeholder:text-subtle"
            />
          </div>

          {/* Tags */}
          <section className="mt-4 border-t border-line pt-4" aria-labelledby="tags-label">
            <label id="tags-label" htmlFor="tag-input" className="eyebrow block">
              Tags
            </label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {draft.tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex h-7 items-center gap-1 rounded-full border border-line bg-surface pl-2.5 pr-1 text-xs text-muted"
                >
                  <span>#{tag}</span>
                  <button
                    type="button"
                    aria-label={`Remove tag ${tag}`}
                    onClick={() => removeTag(tag)}
                    className="tap flex h-5 w-5 items-center justify-center rounded-full text-subtle hover:bg-white/10 hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
                  >
                    <X size={11} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                </span>
              ))}
              <input
                id="tag-input"
                type="text"
                value={tagInput}
                onChange={(event) => {
                  tagInputRef.current = event.target.value;
                  setTagInput(event.target.value);
                }}
                onKeyDown={handleTagKeyDown}
                onBlur={commitTagInput}
                placeholder={draft.tags.length > 0 ? 'Add another…' : 'Add a tag…'}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="done"
                className="h-8 min-w-[110px] flex-1 bg-transparent text-base text-ink outline-none placeholder:text-subtle focus-visible:ring-0 sm:text-sm"
              />
            </div>
            <p className="mt-1.5 text-[11px] leading-5 text-subtle">Press Enter or comma to add a tag.</p>
          </section>

          {/* Photos */}
          <section className="mt-5 border-t border-line pt-4" aria-labelledby="photos-label">
            <div className="flex items-center justify-between gap-2">
              <h3 id="photos-label" className="eyebrow">
                Photos
              </h3>
              {draft.imageIds.length > 0 ? (
                <span className="font-mono text-[10px] text-subtle">
                  {draft.imageIds.length}/{MAX_IMAGES} attached
                </span>
              ) : null}
            </div>

            <div
              className={cn(
                'mt-2 rounded-xl border border-dashed p-3 transition-colors',
                dragActive ? 'border-accent/60 bg-accent/5' : 'border-line bg-surface/60',
              )}
              onDragOver={(event) => {
                event.preventDefault();
                if (!dragActive) setDragActive(true);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragActive(false);
              }}
              onDrop={handleDrop}
            >
              {draft.imageIds.length > 0 ? (
                <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {draft.imageIds.map((imageId) => {
                    const url = mediaUrls[imageId];
                    if (!url) return null;
                    return (
                      <div
                        key={imageId}
                        className="relative aspect-square overflow-hidden rounded-lg border border-line bg-elevated"
                      >
                        <button
                          type="button"
                          onClick={() => setLightboxId(imageId)}
                          aria-label="View photo full size"
                          className="block h-full w-full focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent"
                        >
                          <img src={url} alt="Attached photo" className="h-full w-full object-cover" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void removeImage(imageId)}
                          aria-label="Remove photo"
                          className="tap absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full border border-line bg-canvas/85 text-muted backdrop-blur-sm hover:text-danger focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
                        >
                          <X size={14} strokeWidth={1.5} aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2 text-xs leading-5 text-muted">
                  <ImagePlus size={16} strokeWidth={1.5} className="shrink-0 text-subtle" aria-hidden="true" />
                  <span>{dragActive ? 'Drop photos to attach them.' : 'Drag photos here, or choose from your library.'}</span>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={compressingCount > 0}
                >
                  {compressingCount > 0 ? (
                    <>
                      <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                      Optimizing…
                    </>
                  ) : (
                    <>
                      <ImagePlus size={14} strokeWidth={1.5} aria-hidden="true" />
                      Add photos
                    </>
                  )}
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={handleFileInput}
                />
              </div>
              {mediaError ? (
                <p role="alert" className="mt-2 text-xs leading-5 text-danger">
                  {mediaError}
                </p>
              ) : null}
            </div>
            <p className="mt-1.5 text-[11px] leading-5 text-subtle">
              Photos are resized on this device before they are stored, so your journal stays quick and compact.
            </p>
          </section>

          {/* Voice note */}
          <section className="mt-5 border-t border-line pt-4" aria-labelledby="voice-label">
            <div className="flex items-center justify-between gap-2">
              <h3 id="voice-label" className="eyebrow">
                Voice note
              </h3>
              {draft.voiceId && !recording ? (
                <button
                  type="button"
                  onClick={() => void removeVoiceNote()}
                  className="tap inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-subtle transition-colors hover:bg-danger/10 hover:text-danger focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
                >
                  <Trash2 size={13} strokeWidth={1.5} aria-hidden="true" />
                  Remove
                </button>
              ) : null}
            </div>

            <div className="mt-2 rounded-xl border border-line bg-surface p-3">
              {recording ? (
                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="animate-rec h-2.5 w-2.5 rounded-full bg-danger" aria-hidden="true" />
                      <span className="font-mono text-sm tabular-nums text-ink">{formatStopwatch(recordingMs)}</span>
                      <span className="text-xs text-muted">Recording</span>
                    </div>
                    <Button variant="danger-solid" size="sm" onClick={() => stopRecording(false)}>
                      <Square size={13} strokeWidth={2} aria-hidden="true" />
                      Stop
                    </Button>
                  </div>
                  <div className="mt-3 rounded-lg border border-line bg-canvas px-3 py-2.5">
                    <p className="eyebrow flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          speechNotice ? 'bg-subtle' : 'animate-rec bg-success',
                        )}
                      />
                      {speechNotice ? 'Transcription' : 'Live transcript'}
                    </p>
                    <p className="mt-1.5 min-h-[20px] whitespace-pre-line text-sm leading-6 text-ink">
                      {liveTranscript || (speechNotice ? 'Audio only for this recording.' : 'Listening…')}
                    </p>
                    {speechNotice ? <p className="mt-1 text-xs leading-5 text-muted">{speechNotice}</p> : null}
                  </div>
                </div>
              ) : draft.voiceId && mediaUrls[draft.voiceId] ? (
                <div>
                  <audio
                    controls
                    src={mediaUrls[draft.voiceId]}
                    aria-label="Voice note recording"
                    className="h-10 w-full"
                  />
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs leading-5 text-subtle">Stored on this device. Record again to replace it.</p>
                    <Button variant="secondary" size="sm" onClick={() => void startRecording()} disabled={finalizingAudio}>
                      {finalizingAudio ? (
                        <>
                          <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                          Saving…
                        </>
                      ) : (
                        <>
                          <Mic size={14} strokeWidth={1.5} aria-hidden="true" />
                          Re-record
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2 text-xs leading-5 text-muted">
                    <Mic size={16} strokeWidth={1.5} className="shrink-0 text-subtle" aria-hidden="true" />
                    <span>{finalizingAudio ? 'Saving recording…' : 'Record a voice note. Audio never leaves this device.'}</span>
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => void startRecording()} disabled={finalizingAudio}>
                    {finalizingAudio ? (
                      <>
                        <Loader2 size={14} strokeWidth={1.5} className="animate-spin" aria-hidden="true" />
                        Saving…
                      </>
                    ) : (
                      <>
                        <Mic size={14} strokeWidth={1.5} aria-hidden="true" />
                        Record
                      </>
                    )}
                  </Button>
                </div>
              )}

              {voiceError ? (
                <p role="alert" className="mt-2 text-xs leading-5 text-danger">
                  {voiceError}
                </p>
              ) : null}
              {!recording && !speechSupported ? (
                <p className="mt-2 text-xs leading-5 text-subtle">
                  Live transcription isn’t supported in this browser. Voice notes still record and save locally.
                </p>
              ) : null}
            </div>

            {!recording && (draft.voiceId || draft.transcript) ? (
              <div className="mt-3">
                <label htmlFor="voice-transcript" className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="eyebrow">Transcript</span>
                  <span className="text-[11px] leading-5 text-subtle">Searchable in Journal</span>
                </label>
                <textarea
                  id="voice-transcript"
                  value={draft.transcript}
                  onChange={(event) => updateDraft({ transcript: event.target.value })}
                  rows={3}
                  placeholder="No transcript yet. Type or edit the spoken words here."
                  className="w-full resize-y rounded-lg border border-line bg-surface px-3 py-2.5 text-base leading-6 text-ink placeholder:text-subtle transition-colors hover:border-white/15 focus:border-accent/60 focus:outline-none focus-visible:ring-1 focus-visible:ring-accent sm:text-sm"
                />
              </div>
            ) : null}
          </section>

          {isExisting ? (
            <div className="mt-8 flex justify-end border-t border-line pt-4">
              <Button
                variant="ghost"
                size="sm"
                className="text-subtle hover:bg-danger/10 hover:text-danger"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />
                Delete entry
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Template overwrite confirmation */}
      <ConfirmDialog
        open={pendingTemplate !== null}
        title="Replace current text?"
        eyebrow="Template"
        message={
          pendingTemplate
            ? `Applying “${pendingTemplate.name}” replaces your title, notebook, mood and body text. Tags, photos and voice notes stay as they are.`
            : ''
        }
        confirmLabel="Apply template"
        onConfirm={() => {
          if (pendingTemplate) applyTemplate(pendingTemplate);
        }}
        onClose={() => setPendingTemplate(null)}
      />

      {/* Delete confirmation */}
      <ConfirmDialog
        open={confirmDelete}
        title="Delete this entry?"
        eyebrow="Permanent"
        tone="danger"
        message="This permanently removes the entry, its photos and its voice note from this device. This cannot be undone."
        confirmLabel="Delete entry"
        onConfirm={handleDelete}
        onClose={() => setConfirmDelete(false)}
      />

      {/* Photo lightbox */}
      {lightboxUrl ? (
        <div
          className="animate-fade-in fixed inset-0 z-[65] flex items-center justify-center bg-black/90 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Photo preview"
          onClick={() => setLightboxId(null)}
        >
          <img
            src={lightboxUrl}
            alt="Attached photo preview"
            className="max-h-[86dvh] max-w-full rounded-lg object-contain"
            onClick={(event) => event.stopPropagation()}
          />
          <button
            type="button"
            aria-label="Close photo preview"
            onClick={() => setLightboxId(null)}
            className="tap absolute right-4 flex h-10 w-10 items-center justify-center rounded-full border border-line bg-elevated text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent active:scale-[0.98]"
            style={{ top: 'calc(env(safe-area-inset-top, 0px) + 12px)' }}
          >
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
