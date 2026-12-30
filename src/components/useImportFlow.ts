import { useRef, useState, type ChangeEvent, type RefObject } from 'react';
import { useTralo } from '../store/TraloContext';
import { parseBackupJson, parseTextImport, summarizeBackup } from '../lib/export';
import { readFileAsText } from '../lib/utils';
import type { PendingImport } from './ImportDialog';

export interface ImportMessage {
  tone: 'success' | 'error';
  text: string;
}

export interface ImportFlowOptions {
  /** Runs after a .md / .txt file has been added to the Journal. */
  onTextImported?: (count: number) => void | Promise<void>;
  /** Runs after a .json backup has been imported (or merged/replaced). */
  onBackupImported?: () => void | Promise<void>;
}

export interface ImportFlow {
  importingText: boolean;
  dataMessage: ImportMessage | null;
  setDataMessage: (message: ImportMessage | null) => void;
  pendingImport: PendingImport | null;
  fileInputRef: RefObject<HTMLInputElement | null>;
  openFilePicker: () => void;
  handleImportFile: (event: ChangeEvent<HTMLInputElement>) => Promise<void>;
  closeImport: () => void;
  handleImported: () => Promise<void>;
  reset: () => void;
}

/**
 * Shared import controller for Settings and Onboarding. Handles JSON backups
 * (Zod-validated, then merge/replace via ImportDialog) and .md/.txt journal imports.
 */
export function useImportFlow(options: ImportFlowOptions = {}): ImportFlow {
  const { importTextEntries, settings, showToast } = useTralo();
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const vaultOnRef = useRef(settings.vault.enabled);
  vaultOnRef.current = settings.vault.enabled;

  const [importingText, setImportingText] = useState(false);
  const [dataMessage, setDataMessage] = useState<ImportMessage | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const openFilePicker = () => {
    if (importingText) return;
    setDataMessage(null);
    fileInputRef.current?.click();
  };

  const reset = () => {
    setImportingText(false);
    setDataMessage(null);
    setPendingImport(null);
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setDataMessage(null);
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.json') || file.type === 'application/json') {
        const text = await readFileAsText(file);
        const parsed = parseBackupJson(text);
        if (!parsed.ok) {
          setDataMessage({ tone: 'error', text: parsed.error });
          return;
        }
        setPendingImport({
          filename: file.name,
          backup: parsed.backup,
          summary: summarizeBackup(parsed.backup),
        });
        return;
      }
      if (
        lower.endsWith('.md') ||
        lower.endsWith('.markdown') ||
        lower.endsWith('.txt') ||
        file.type.startsWith('text/')
      ) {
        setImportingText(true);
        const text = await readFileAsText(file);
        const items = parseTextImport(text, file.name);
        if (items.length === 0) {
          setDataMessage({ tone: 'error', text: 'No readable text was found in that file.' });
          return;
        }
        const count = await importTextEntries(items);
        // Onboarding uses this callback to finish setup (and encrypt if requested).
        await optionsRef.current.onTextImported?.(count);
        setDataMessage({
          tone: 'success',
          text: `Imported ${count} ${count === 1 ? 'entry' : 'entries'} into your Journal${
            vaultOnRef.current ? ', encrypted in your vault' : ''
          }.`,
        });
        showToast(`Imported ${count} ${count === 1 ? 'entry' : 'entries'}`, 'success');
        return;
      }
      setDataMessage({
        tone: 'error',
        text: 'Choose a Tralo .json backup, or a .md / .txt file to import into your Journal.',
      });
    } catch (err) {
      setDataMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'That file could not be read.',
      });
    } finally {
      setImportingText(false);
    }
  };

  const closeImport = () => setPendingImport(null);

  const handleImported = async () => {
    setPendingImport(null);
    try {
      await optionsRef.current.onBackupImported?.();
    } catch (err) {
      setDataMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'The backup was imported, but setup could not be finished.',
      });
    }
  };

  return {
    importingText,
    dataMessage,
    setDataMessage,
    pendingImport,
    fileInputRef,
    openFilePicker,
    handleImportFile,
    closeImport,
    handleImported,
    reset,
  };
}
