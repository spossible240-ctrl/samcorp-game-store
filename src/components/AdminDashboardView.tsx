import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import {
  Plus,
  Trash2,
  Upload,
  Lock,
  Save,
  Megaphone,
  Users,
  ShoppingBag,
  Gamepad2,
  LifeBuoy,
  HardDrive,
  ShieldAlert,
  ShieldCheck,
  Monitor,
  Smartphone,
  FileArchive,
  RefreshCw,
  CloudUpload,
  CheckCircle2,
  AlertTriangle,
  X,
  KeyRound,
  ImagePlus,
  Star,
  Link2,
  Pencil,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
} from 'lucide-react';
import {
  api,
  formatOrderMethodLabel,
  type AdminOverview,
  type AdminStatus,
  type CloudflareManagementReport,
  type R2RoundTripReport,
} from '../lib/api';
import { formatUsdPrice } from '../lib/currency';
import { GameCover } from './GameCover';
import { ItemImageCreativeModal } from './ItemImageCreativeModal';
import type {
  Announcement,
  AppCategory,
  CatalogCategory,
  EditionKey,
  GameCategory,
  GameProduct,
  PaymentCapabilitiesResponse,
  StoreChannel,
} from '../types';
import type { StoreMode } from './StoreSwitcher';

const MAX_ITEM_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
]);
const ALLOWED_IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|avif)$/i;

function isValidMediaImageUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes('..')) return false;
  if (
    trimmed.startsWith('/assets/') ||
    trimmed.startsWith('/src/assets/') ||
    trimmed.startsWith('/api/media/')
  ) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const GAME_CATEGORIES: GameCategory[] = ['Racing', 'Action', 'Tactical', 'Simulation'];
const APP_CATEGORIES: AppCategory[] = [
  'Productivity',
  'Utilities',
  'Developer Tools',
  'Media & Audio',
  'System Security',
];

const EDITION_BUILD_META: Record<
  EditionKey,
  { heading: string; tierTag: string; acceptExtensions: string; requiredExt: '.zip' | '.apk'; extLabel: string }
> = {
  'windows-lite': {
    heading: '1. Windows Lite (Free Demo)',
    tierTag: 'Free Demo · Windows',
    acceptExtensions: '.zip',
    requiredExt: '.zip',
    extLabel: 'Windows ZIP (.zip)',
  },
  'windows-full': {
    heading: '2. Windows Full (Paid)',
    tierTag: 'Paid · Windows',
    acceptExtensions: '.zip',
    requiredExt: '.zip',
    extLabel: 'Windows ZIP (.zip)',
  },
  'android-lite': {
    heading: '3. Android Lite (Free Demo)',
    tierTag: 'Free Demo · Android',
    acceptExtensions: '.apk',
    requiredExt: '.apk',
    extLabel: 'Android APK (.apk)',
  },
  'android-full': {
    heading: '4. Android Full (Paid)',
    tierTag: 'Paid · Android',
    acceptExtensions: '.apk',
    requiredExt: '.apk',
    extLabel: 'Android APK (.apk)',
  },
};

function formatFileSizeBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB (${bytes.toLocaleString()} bytes)`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(2)} MB (${bytes.toLocaleString()} bytes)`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB (${bytes.toLocaleString()} bytes)`;
}

function formatCompactSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

type QueuedUploadStatus = 'queued' | 'uploading' | 'completed' | 'failed' | 'cancelled';

interface QueuedBuildUpload {
  queueId: string;
  file: File;
  editionId: EditionKey;
  status: QueuedUploadStatus;
  progress: number;
  loadedBytes: number;
  totalBytes: number;
  error: string | null;
}

function getCompatibleEditionsForFile(fileName: string): EditionKey[] {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.zip')) return ['windows-lite', 'windows-full'];
  if (lower.endsWith('.apk')) return ['android-lite', 'android-full'];
  return [];
}

function assignEditionForDroppedFile(
  fileName: string,
  usedEditions: Set<EditionKey>
): EditionKey | null {
  const compatible = getCompatibleEditionsForFile(fileName);
  if (compatible.length === 0) return null;

  const lower = fileName.toLowerCase();
  const prefersLite = /\b(lite|demo|free|trial)\b|[-_](lite|demo|free|trial)/.test(lower);
  const prefersFull = /\b(full|paid|retail|complete|pro)\b|[-_](full|paid|retail|complete)/.test(lower);

  const [liteId, fullId] = compatible;
  const preferredOrder: EditionKey[] = prefersFull
    ? [fullId, liteId]
    : prefersLite
      ? [liteId, fullId]
      : [liteId, fullId];

  const availableSlot = preferredOrder.find((edId) => !usedEditions.has(edId));
  return availableSlot || preferredOrder[0];
}

interface AdminDashboardViewProps {
  adminToken: string | null;
  activeStore?: StoreMode;
  onAdminAuthenticated: (token: string) => void;
  onAdminLogout: () => void;
  onCatalogMutated: () => void;
}

type AdminTab = 'catalog' | 'orders' | 'announcements' | 'tickets';
type AdminStoreFilter = 'all' | StoreChannel;

export function AdminDashboardView({
  adminToken,
  activeStore = 'games',
  onAdminAuthenticated,
  onAdminLogout,
  onCatalogMutated,
}: AdminDashboardViewProps) {
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [passcode, setPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [tab, setTab] = useState<AdminTab>('catalog');
  const [storeFilter, setStoreFilter] = useState<AdminStoreFilter>(() =>
    activeStore === 'apps' ? 'apps' : 'all'
  );
  const [selectedGameId, setSelectedGameId] = useState<string>('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add Game / App Form State
  const [showAddGame, setShowAddGame] = useState(false);
  const [newStoreChannel, setNewStoreChannel] = useState<StoreChannel>(() =>
    activeStore === 'apps' ? 'apps' : 'games'
  );
  const [newTitle, setNewTitle] = useState('');
  const [newSubtitle, setNewSubtitle] = useState('');
  const [newDev, setNewDev] = useState('SAMCORP Interactive');
  const [newCat, setNewCat] = useState<CatalogCategory>(() =>
    activeStore === 'apps' ? 'Productivity' : 'Action'
  );
  const [newPrice, setNewPrice] = useState(200);
  const [newDesc, setNewDesc] = useState('');
  const [newCover, setNewCover] = useState('');

  // Edit Selected Catalog Item State
  const [editStoreChannel, setEditStoreChannel] = useState<StoreChannel>('games');
  const [editTitle, setEditTitle] = useState('');
  const [editSubtitle, setEditSubtitle] = useState('');
  const [editDeveloper, setEditDeveloper] = useState('');
  const [editCategory, setEditCategory] = useState<CatalogCategory>('Racing');
  const [editShortDesc, setEditShortDesc] = useState('');
  const [editFullDesc, setEditFullDesc] = useState('');
  const [editCoverImage, setEditCoverImage] = useState('');
  const [editVideoUrl, setEditVideoUrl] = useState('');
  const [editScreenshots, setEditScreenshots] = useState<string[]>([]);
  const [newGalleryImageUrl, setNewGalleryImageUrl] = useState('');
  const [imageUploadBusy, setImageUploadBusy] = useState(false);
  const [removingImageKey, setRemovingImageKey] = useState<string | null>(null);
  const [imageManagerError, setImageManagerError] = useState<string | null>(null);
  const [creativeEditorState, setCreativeEditorState] = useState<{
    open: boolean;
    initialImageSrc: string | null;
    initialRole: 'cover' | 'screenshot';
    sourceGalleryUrl: string | null;
  } | null>(null);
  const [editionDrafts, setEditionDrafts] = useState<
    Record<
      string,
      {
        priceKsh: number;
        version: string;
        releaseDate: string;
        releaseNotes: string;
        availability: 'available' | 'coming-soon';
        fileSizeLabel: string;
      }
    >
  >({});
  const [stagedBuildFiles, setStagedBuildFiles] = useState<Record<string, File | null>>({});
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});
  const [uploadingEditions, setUploadingEditions] = useState<Record<string, boolean>>({});
  const [buildErrors, setBuildErrors] = useState<Record<string, string | null>>({});
  const [savingBuildId, setSavingBuildId] = useState<string | null>(null);
  const [deletingBuildId, setDeletingBuildId] = useState<string | null>(null);
  const [confirmDeleteBuildId, setConfirmDeleteBuildId] = useState<string | null>(null);
  const [r2VerifyLoading, setR2VerifyLoading] = useState(false);
  const [r2VerifyResult, setR2VerifyResult] = useState<R2RoundTripReport | null>(null);
  const [dropZoneActive, setDropZoneActive] = useState(false);
  const [dropZoneError, setDropZoneError] = useState<string | null>(null);
  const [dropQueue, setDropQueue] = useState<QueuedBuildUpload[]>([]);
  const uploadAbortControllersRef = useRef<Record<string, AbortController>>({});
  const [updateNoteVersion, setUpdateNoteVersion] = useState('');
  const [updateNoteSummary, setUpdateNoteSummary] = useState('');

  // Change Passcode Panel
  const [changePasscodeOpen, setChangePasscodeOpen] = useState(false);
  const [currentPasscodeInput, setCurrentPasscodeInput] = useState('');
  const [newPasscodeInput, setNewPasscodeInput] = useState('');
  const [confirmPasscodeInput, setConfirmPasscodeInput] = useState('');
  const [passcodeUpdating, setPasscodeUpdating] = useState(false);
  const [passcodeError, setPasscodeError] = useState<string | null>(null);
  const [passcodeNotice, setPasscodeNotice] = useState<{
    message: string;
    requiresHostSecretSync: boolean;
  } | null>(null);
  const [cfVerifyLoading, setCfVerifyLoading] = useState(false);
  const [cfVerifyReport, setCfVerifyReport] = useState<CloudflareManagementReport | null>(null);
  const [paymentCapabilities, setPaymentCapabilities] =
    useState<PaymentCapabilitiesResponse | null>(null);

  // Announcement Form
  const [annTitle, setAnnTitle] = useState('');
  const [annCat, setAnnCat] = useState<Announcement['category']>('Release');
  const [annBody, setAnnBody] = useState('');
  const [annPinned, setAnnPinned] = useState(false);

  useEffect(() => {
    api
      .getAdminStatus(adminToken)
      .then(setStatus)
      .catch(() => {
        setStatus({ envPasscodeConfigured: false, claimed: false, authenticated: false });
      });
  }, [adminToken]);

  async function loadOverview(token: string, preserveActiveUploads = false) {
    try {
      const [data, caps] = await Promise.all([
        api.getAdminOverview(token),
        api.getPaymentCapabilities().catch(() => null),
      ]);
      setOverview(data);
      if (caps) setPaymentCapabilities(caps);
      if (data.games.length > 0 && !selectedGameId) {
        const preferredFirst =
          storeFilter === 'all'
            ? data.games[0]
            : data.games.find((g) => (g.storeChannel || 'games') === storeFilter) || data.games[0];
        syncEditorWithGame(preferredFirst, preserveActiveUploads);
      } else if (selectedGameId) {
        const found = data.games.find((g) => g.id === selectedGameId) || data.games[0];
        if (found) syncEditorWithGame(found, preserveActiveUploads);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load admin overview.');
    }
  }

  useEffect(() => {
    if (adminToken) {
      loadOverview(adminToken);
    }
  }, [adminToken]);

  function syncEditorWithGame(game: GameProduct, preserveActiveUploads = false) {
    const isSwitchingGame = selectedGameId !== '' && selectedGameId !== game.id;
    setSelectedGameId(game.id);
    setEditStoreChannel(game.storeChannel === 'apps' ? 'apps' : 'games');
    setEditTitle(game.title);
    setEditSubtitle(game.subtitle);
    setEditDeveloper(game.developer);
    setEditCategory(game.category);
    setEditShortDesc(game.shortDescription);
    setEditFullDesc(game.fullDescription);
    setEditCoverImage(game.coverImage.startsWith('svg:') ? '' : game.coverImage);
    setEditVideoUrl(game.videoUrl || '');
    setEditScreenshots(Array.isArray(game.screenshots) ? game.screenshots : []);
    setNewGalleryImageUrl('');
    setImageManagerError(null);
    setRemovingImageKey(null);
    setCreativeEditorState(null);
    const drafts: Record<
      string,
      {
        priceKsh: number;
        version: string;
        releaseDate: string;
        releaseNotes: string;
        availability: 'available' | 'coming-soon';
        fileSizeLabel: string;
      }
    > = {};
    for (const ed of game.editions) {
      drafts[ed.id] = {
        priceKsh: ed.priceKsh,
        version: ed.version,
        releaseDate: ed.releaseDate || 'TBA',
        releaseNotes: ed.releaseNotes || '',
        availability: ed.availability,
        fileSizeLabel: ed.fileSizeLabel,
      };
    }
    setEditionDrafts(drafts);

    if (!preserveActiveUploads || isSwitchingGame) {
      Object.values(uploadAbortControllersRef.current).forEach((ctrl) => ctrl.abort());
      uploadAbortControllersRef.current = {};
      setStagedBuildFiles({});
      setUploadProgress({});
      setUploadingEditions({});
      setBuildErrors({});
      setConfirmDeleteBuildId(null);
      setDropQueue([]);
      setDropZoneError(null);
    }
  }

  async function handleAdminAuth(e: FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const needsClaim = status && !status.envPasscodeConfigured && !status.claimed;
      const res = needsClaim
        ? await api.claimAdmin(passcode)
        : await api.loginAdmin(passcode);
      onAdminAuthenticated(res.token);
      setPasscode('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Admin authentication failed.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleChangePasscode(e: FormEvent) {
    e.preventDefault();
    if (!adminToken) return;
    setPasscodeError(null);
    setPasscodeNotice(null);

    if (newPasscodeInput.length < 8) {
      setPasscodeError('New admin passcode must be at least 8 characters long.');
      return;
    }
    if (newPasscodeInput !== confirmPasscodeInput) {
      setPasscodeError('New passcode and confirmation do not match.');
      return;
    }
    if (currentPasscodeInput === newPasscodeInput) {
      setPasscodeError('New admin passcode must differ from your current passcode.');
      return;
    }

    setPasscodeUpdating(true);
    try {
      const res = await api.changeAdminPasscode(adminToken, {
        currentPasscode: currentPasscodeInput,
        newPasscode: newPasscodeInput,
      });
      if (res.token) {
        onAdminAuthenticated(res.token);
      }
      setCurrentPasscodeInput('');
      setNewPasscodeInput('');
      setConfirmPasscodeInput('');
      setPasscodeNotice({
        message: res.message,
        requiresHostSecretSync: Boolean(res.requiresHostSecretSync),
      });
      const latestStatus = await api.getAdminStatus(res.token || adminToken).catch(() => null);
      if (latestStatus) setStatus(latestStatus);
    } catch (err) {
      setPasscodeError(
        err instanceof Error ? err.message : 'Unable to change admin passcode.'
      );
    } finally {
      setPasscodeUpdating(false);
    }
  }

  async function handleVerifyCloudflareManagement() {
    if (!adminToken) return;
    setCfVerifyLoading(true);
    setPasscodeError(null);
    try {
      const report = await api.verifyCloudflareManagement(adminToken);
      setCfVerifyReport(report);
    } catch (err) {
      const payload = (err as { payload?: CloudflareManagementReport })?.payload;
      if (payload && payload.envVars && payload.checks) {
        setCfVerifyReport(payload);
      } else {
        setPasscodeError(
          err instanceof Error ? err.message : 'Unable to verify Cloudflare management API.'
        );
      }
    } finally {
      setCfVerifyLoading(false);
    }
  }

  async function handleAddGame(e: FormEvent) {
    e.preventDefault();
    if (!adminToken) return;
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await api.createGame(adminToken, {
        storeChannel: newStoreChannel,
        title: newTitle,
        subtitle:
          newSubtitle ||
          (newStoreChannel === 'apps'
            ? 'Android & Windows Application'
            : 'Digital PC & Mobile Edition'),
        developer: newDev,
        category: newCat,
        shortDescription: newDesc,
        fullDescription: newDesc,
        windowsFullPrice: Number(newPrice) || 0,
        coverImage: newCover.trim() || undefined,
      });
      setNewTitle('');
      setNewSubtitle('');
      setNewDesc('');
      setNewCover('');
      setShowAddGame(false);
      if (storeFilter !== 'all' && storeFilter !== newStoreChannel) {
        setStoreFilter(newStoreChannel);
      }
      await loadOverview(adminToken);
      syncEditorWithGame(res.game);
      onCatalogMutated();
      setFeedback(
        `Added "${res.game.title}" to the ${newStoreChannel === 'apps' ? 'SAMCORP App Store' : 'SAMCORP Game Store'} catalog.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not create catalog entry.');
    }
  }

  function applyUpdatedGameImages(updatedGame: GameProduct) {
    setEditCoverImage(updatedGame.coverImage.startsWith('svg:') ? '' : updatedGame.coverImage);
    setEditScreenshots(Array.isArray(updatedGame.screenshots) ? updatedGame.screenshots : []);
    setOverview((prev) =>
      prev
        ? {
            ...prev,
            games: prev.games.map((g) => (g.id === updatedGame.id ? updatedGame : g)),
          }
        : prev
    );
    onCatalogMutated();
  }

  function validateSelectedImageFile(file: File): string | null {
    if (file.size === 0) {
      return `"${file.name}" is empty.`;
    }
    if (file.size > MAX_ITEM_IMAGE_BYTES) {
      return `"${file.name}" exceeds the 10 MB image upload limit.`;
    }
    const typeAllowed = file.type ? ALLOWED_IMAGE_MIME_TYPES.has(file.type.toLowerCase()) : false;
    const extAllowed = ALLOWED_IMAGE_EXTENSIONS.test(file.name);
    if (!typeAllowed && !extAllowed) {
      return `"${file.name}" must be a PNG, JPEG, WebP, or AVIF image.`;
    }
    return null;
  }

  async function handleUploadCoverFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !adminToken || !selectedGameId) return;

    setImageManagerError(null);
    setErrorMsg(null);
    setFeedback(null);

    const validationError = validateSelectedImageFile(file);
    if (validationError) {
      setImageManagerError(validationError);
      return;
    }

    setImageUploadBusy(true);
    try {
      const res = await api.uploadItemImage(adminToken, selectedGameId, file, 'cover');
      applyUpdatedGameImages(res.game);
      setFeedback('Updated item cover image.');
    } catch (err) {
      setImageManagerError(
        err instanceof Error ? err.message : 'Failed to upload cover image.'
      );
    } finally {
      setImageUploadBusy(false);
    }
  }

  async function handleRemoveCoverImage() {
    if (!adminToken || !selectedGameId) return;
    setImageManagerError(null);
    setErrorMsg(null);
    setFeedback(null);
    setRemovingImageKey('cover');
    try {
      const res = await api.deleteItemImage(adminToken, selectedGameId, 'cover');
      applyUpdatedGameImages(res.game);
      setFeedback('Removed custom cover image and restored default SAMCORP artwork.');
    } catch (err) {
      setImageManagerError(
        err instanceof Error ? err.message : 'Failed to remove cover image.'
      );
    } finally {
      setRemovingImageKey(null);
    }
  }

  async function handleUploadGalleryFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length === 0 || !adminToken || !selectedGameId) return;

    setImageManagerError(null);
    setErrorMsg(null);
    setFeedback(null);

    for (const file of files) {
      const validationError = validateSelectedImageFile(file);
      if (validationError) {
        setImageManagerError(validationError);
        return;
      }
    }

    setImageUploadBusy(true);
    let uploadedCount = 0;
    try {
      for (const file of files) {
        const res = await api.uploadItemImage(adminToken, selectedGameId, file, 'screenshot');
        applyUpdatedGameImages(res.game);
        uploadedCount += 1;
      }
      setFeedback(
        `Added ${uploadedCount} image${uploadedCount === 1 ? '' : 's'} to the item gallery.`
      );
    } catch (err) {
      setImageManagerError(
        err instanceof Error ? err.message : 'Failed while uploading gallery images.'
      );
    } finally {
      setImageUploadBusy(false);
    }
  }

  async function handleAddGalleryImageUrl() {
    if (!adminToken || !selectedGameId) return;
    const trimmed = newGalleryImageUrl.trim();
    setImageManagerError(null);
    setErrorMsg(null);
    setFeedback(null);

    if (!trimmed) {
      setImageManagerError('Enter an image URL before adding.');
      return;
    }
    if (!isValidMediaImageUrl(trimmed)) {
      setImageManagerError('Enter a valid https://, http://, /assets/, or /api/media/ image URL.');
      return;
    }
    if (editScreenshots.includes(trimmed)) {
      setImageManagerError('This image is already in the item gallery.');
      return;
    }

    setImageUploadBusy(true);
    try {
      const nextScreenshots = [...editScreenshots, trimmed];
      const res = await api.updateGame(adminToken, selectedGameId, {
        screenshots: nextScreenshots,
      });
      applyUpdatedGameImages(res.game);
      setNewGalleryImageUrl('');
      setFeedback('Added gallery image URL.');
    } catch (err) {
      setImageManagerError(
        err instanceof Error ? err.message : 'Failed to add gallery image URL.'
      );
    } finally {
      setImageUploadBusy(false);
    }
  }

  async function handleSetGalleryAsCover(imageUrl: string) {
    if (!adminToken || !selectedGameId) return;
    setImageManagerError(null);
    setErrorMsg(null);
    setFeedback(null);
    setImageUploadBusy(true);
    try {
      const res = await api.updateGame(adminToken, selectedGameId, {
        coverImage: imageUrl,
      });
      applyUpdatedGameImages(res.game);
      setFeedback('Promoted gallery image to item cover.');
    } catch (err) {
      setImageManagerError(
        err instanceof Error ? err.message : 'Failed to update cover image.'
      );
    } finally {
      setImageUploadBusy(false);
    }
  }

  async function handleRemoveGalleryImage(imageUrl: string) {
    if (!adminToken || !selectedGameId) return;
    setImageManagerError(null);
    setErrorMsg(null);
    setFeedback(null);
    setRemovingImageKey(imageUrl);
    try {
      const res = await api.deleteItemImage(adminToken, selectedGameId, 'screenshot', imageUrl);
      applyUpdatedGameImages(res.game);
      setFeedback('Removed image from item gallery.');
    } catch (err) {
      setImageManagerError(
        err instanceof Error ? err.message : 'Failed to remove gallery image.'
      );
    } finally {
      setRemovingImageKey(null);
    }
  }

  async function handleReorderGalleryImage(index: number, direction: -1 | 1) {
    if (!adminToken || !selectedGameId) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= editScreenshots.length) return;

    const reordered = [...editScreenshots];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);

    setImageManagerError(null);
    setImageUploadBusy(true);
    try {
      const res = await api.updateGame(adminToken, selectedGameId, {
        screenshots: reordered,
      });
      applyUpdatedGameImages(res.game);
      setFeedback('Updated gallery image order.');
    } catch (err) {
      setImageManagerError(
        err instanceof Error ? err.message : 'Failed to reorder gallery images.'
      );
    } finally {
      setImageUploadBusy(false);
    }
  }

  async function handleSaveCreativeImage(
    file: File,
    role: 'cover' | 'screenshot',
    replaceUrl?: string | null
  ) {
    if (!adminToken || !selectedGameId) {
      throw new Error('Admin session required.');
    }
    setImageManagerError(null);
    setErrorMsg(null);
    setFeedback(null);

    const oldIndex = replaceUrl ? editScreenshots.indexOf(replaceUrl) : -1;
    const uploadRes = await api.uploadItemImage(adminToken, selectedGameId, file, role);
    let latestGame = uploadRes.game;

    if (role === 'screenshot' && replaceUrl && replaceUrl !== uploadRes.imageUrl) {
      try {
        const delRes = await api.deleteItemImage(
          adminToken,
          selectedGameId,
          'screenshot',
          replaceUrl
        );
        latestGame = delRes.game;

        if (oldIndex >= 0 && Array.isArray(latestGame.screenshots)) {
          const withoutNew = latestGame.screenshots.filter((s) => s !== uploadRes.imageUrl);
          const boundedIndex = Math.min(oldIndex, withoutNew.length);
          withoutNew.splice(boundedIndex, 0, uploadRes.imageUrl);
          const orderRes = await api.updateGame(adminToken, selectedGameId, {
            screenshots: withoutNew,
          });
          latestGame = orderRes.game;
        }
      } catch {
        // Keep newly uploaded creative even if cleanup/reordering fails
      }
    }

    applyUpdatedGameImages(latestGame);
    setFeedback(
      role === 'cover'
        ? 'Saved edited Product Ad Creative as the item cover image.'
        : replaceUrl
          ? 'Saved edited Product Ad Creative in gallery.'
          : 'Added new Product Ad Creative to gallery.'
    );
  }

  async function handleSaveGame(e: FormEvent) {
    e.preventDefault();
    if (!adminToken || !selectedGameId) return;
    setErrorMsg(null);
    setFeedback(null);
    try {
      const payload: Record<string, unknown> = {
        storeChannel: editStoreChannel,
        title: editTitle,
        subtitle: editSubtitle,
        developer: editDeveloper,
        category: editCategory,
        shortDescription: editShortDesc,
        fullDescription: editFullDesc,
        coverImage: editCoverImage,
        videoUrl: editVideoUrl,
        screenshots: editScreenshots,
      };

      if (updateNoteVersion.trim() && updateNoteSummary.trim()) {
        payload.newUpdateNote = {
          version: updateNoteVersion.trim(),
          summary: updateNoteSummary.trim(),
          changes: [`Published version ${updateNoteVersion.trim()} update via SAMCORP Admin.`],
        };
      }

      await api.updateGame(adminToken, selectedGameId, payload);
      setUpdateNoteVersion('');
      setUpdateNoteSummary('');
      await loadOverview(adminToken);
      onCatalogMutated();
      setFeedback('Catalog metadata and media saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update catalog item.');
    }
  }

  async function handleSaveBuildMetadata(editionId: EditionKey) {
    if (!adminToken || !selectedGameId) return;
    const draft = editionDrafts[editionId];
    if (!draft) return;

    setSavingBuildId(editionId);
    setBuildErrors((prev) => ({ ...prev, [editionId]: null }));
    setErrorMsg(null);
    setFeedback(null);

    try {
      await api.updateGame(adminToken, selectedGameId, {
        editions: [
          {
            id: editionId,
            priceKsh: Number(draft.priceKsh) || 0,
            version: draft.version.trim() || '1.0.0',
            releaseDate: draft.releaseDate.trim() || 'TBA',
            releaseNotes: draft.releaseNotes.trim(),
            availability: draft.availability,
            fileSizeLabel: draft.fileSizeLabel.trim() || 'TBA',
          },
        ],
      });
      await loadOverview(adminToken);
      onCatalogMutated();
      setFeedback(`Saved build details for ${EDITION_BUILD_META[editionId].heading}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save build metadata.';
      setBuildErrors((prev) => ({ ...prev, [editionId]: msg }));
    } finally {
      setSavingBuildId(null);
    }
  }

  async function handleDeleteGame(game: GameProduct) {
    if (!adminToken) return;
    setErrorMsg(null);
    setFeedback(null);
    try {
      await api.deleteGame(adminToken, game.id);
      setSelectedGameId('');
      await loadOverview(adminToken);
      onCatalogMutated();
      setFeedback(`Removed "${game.title}" from catalog.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete game.');
    }
  }

  function handleSelectBuildFile(editionId: EditionKey, event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] || null;
    setBuildErrors((prev) => ({ ...prev, [editionId]: null }));
    if (file) {
      const meta = EDITION_BUILD_META[editionId];
      if (!file.name.toLowerCase().endsWith(meta.requiredExt)) {
        setBuildErrors((prev) => ({
          ...prev,
          [editionId]: `Invalid file type for ${meta.heading}. Select a ${meta.extLabel} file.`,
        }));
        event.target.value = '';
        return;
      }
      if (file.size > 2 * 1024 * 1024 * 1024) {
        setBuildErrors((prev) => ({
          ...prev,
          [editionId]:
            'Selected build exceeds the 2 GB browser upload limit. Use `wrangler r2 object put` for multi-gigabyte archives.',
        }));
        event.target.value = '';
        return;
      }
    }
    setStagedBuildFiles((prev) => ({ ...prev, [editionId]: file }));
    event.target.value = '';
  }

  async function handleVerifyR2Connection() {
    if (!adminToken) return;
    setR2VerifyLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.runR2SelfTest(adminToken);
      if (res && res.steps && res.steps.connect) {
        setR2VerifyResult(res);
      } else {
        setR2VerifyResult({
          timestamp: new Date().toISOString(),
          bucketName: overview?.storageStatus?.bucketName || null,
          allPassed: false,
          steps: {
            connect: {
              ok: false,
              error: 'Received an unexpected R2 diagnostic response format from server.',
            },
            upload: { ok: false },
            retrieve: { ok: false },
            delete: { ok: false },
          },
        });
      }
    } catch (err) {
      const payload = (err as { payload?: R2RoundTripReport })?.payload;
      if (payload && payload.steps && payload.steps.connect) {
        setR2VerifyResult(payload);
      } else {
        setR2VerifyResult({
          timestamp: new Date().toISOString(),
          bucketName: overview?.storageStatus?.bucketName || null,
          allPassed: false,
          steps: {
            connect: {
              ok: false,
              error: err instanceof Error ? err.message : 'Unable to run R2 self-test.',
            },
            upload: { ok: false },
            retrieve: { ok: false },
            delete: { ok: false },
          },
        });
      }
    } finally {
      setR2VerifyLoading(false);
    }
  }

  async function handleUploadBuildToR2(editionId: EditionKey) {
    const file = stagedBuildFiles[editionId];
    if (!file || !adminToken || !selectedGameId) return;

    const draft = editionDrafts[editionId];
    setUploadingEditions((prev) => ({ ...prev, [editionId]: true }));
    setUploadProgress((prev) => ({ ...prev, [editionId]: 0 }));
    setBuildErrors((prev) => ({ ...prev, [editionId]: null }));
    setErrorMsg(null);
    setFeedback(null);

    try {
      await api.uploadEditionBuild(adminToken, selectedGameId, editionId, {
        file,
        version: draft?.version || '1.0.0',
        releaseDate: draft?.releaseDate || new Date().toISOString().slice(0, 10),
        releaseNotes: draft?.releaseNotes || '',
        availability: draft?.availability || 'available',
        priceKsh: Number(draft?.priceKsh ?? 0),
        onProgress: (percent) => {
          setUploadProgress((prev) => ({ ...prev, [editionId]: percent }));
        },
      });

      setStagedBuildFiles((prev) => ({ ...prev, [editionId]: null }));
      await loadOverview(adminToken, true);
      onCatalogMutated();
      setFeedback(
        `Uploaded private build "${file.name}" to Cloudflare R2 for ${EDITION_BUILD_META[editionId].heading}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Build upload failed.';
      setBuildErrors((prev) => ({ ...prev, [editionId]: msg }));
      setErrorMsg(msg);
    } finally {
      setUploadingEditions((prev) => ({ ...prev, [editionId]: false }));
    }
  }

  function enqueueBuildFiles(files: FileList | File[]) {
    setDropZoneError(null);
    const incoming = Array.from(files);
    if (incoming.length === 0) return;

    const rejectedNames: string[] = [];
    const oversizedNames: string[] = [];
    const validFiles: File[] = [];

    for (const file of incoming) {
      const lower = file.name.toLowerCase();
      if (!lower.endsWith('.zip') && !lower.endsWith('.apk')) {
        rejectedNames.push(file.name);
        continue;
      }
      if (file.size > 2 * 1024 * 1024 * 1024) {
        oversizedNames.push(file.name);
        continue;
      }
      validFiles.push(file);
    }

    const warnings: string[] = [];
    if (rejectedNames.length > 0) {
      warnings.push(
        `Skipped unsupported file(s): ${rejectedNames.join(', ')}. Only Windows .zip and Android .apk builds are allowed.`
      );
    }
    if (oversizedNames.length > 0) {
      warnings.push(
        `Skipped file(s) over 2 GB limit: ${oversizedNames.join(', ')}. Use wrangler r2 object put for multi-GB archives.`
      );
    }
    if (warnings.length > 0) {
      setDropZoneError(warnings.join(' '));
    }

    if (validFiles.length === 0) return;

    setDropQueue((prev) => {
      const usedEditions = new Set<EditionKey>(
        prev.filter((item) => item.status !== 'completed').map((item) => item.editionId)
      );
      const nextItems: QueuedBuildUpload[] = [];

      for (const file of validFiles) {
        const assignedEdition = assignEditionForDroppedFile(file.name, usedEditions);
        if (!assignedEdition) continue;
        usedEditions.add(assignedEdition);
        nextItems.push({
          queueId: `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          editionId: assignedEdition,
          status: 'queued',
          progress: 0,
          loadedBytes: 0,
          totalBytes: file.size,
          error: null,
        });
      }

      return [...prev, ...nextItems];
    });
  }

  function handleDropZoneDragOver(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    if (!dropZoneActive) setDropZoneActive(true);
  }

  function handleDropZoneDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDropZoneActive(false);
  }

  function handleDropZoneDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setDropZoneActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      enqueueBuildFiles(e.dataTransfer.files);
    }
  }

  function handleQueueTargetChange(queueId: string, nextEdition: EditionKey) {
    setDropQueue((prev) =>
      prev.map((item) =>
        item.queueId === queueId
          ? {
              ...item,
              editionId: nextEdition,
              error: null,
              status: item.status === 'failed' || item.status === 'cancelled' ? 'queued' : item.status,
            }
          : item
      )
    );
  }

  function handleCancelOrRemoveQueueItem(item: QueuedBuildUpload) {
    if (item.status === 'uploading') {
      uploadAbortControllersRef.current[item.queueId]?.abort();
      return;
    }
    setDropQueue((prev) => prev.filter((q) => q.queueId !== item.queueId));
  }

  async function executeSingleQueuedUpload(item: QueuedBuildUpload): Promise<boolean> {
    if (!adminToken || !selectedGameId) return false;

    const meta = EDITION_BUILD_META[item.editionId];
    if (!item.file.name.toLowerCase().endsWith(meta.requiredExt)) {
      setDropQueue((prev) =>
        prev.map((q) =>
          q.queueId === item.queueId
            ? {
                ...q,
                status: 'failed',
                error: `File "${item.file.name}" requires ${meta.extLabel} for ${meta.heading}.`,
              }
            : q
        )
      );
      return false;
    }

    const controller = new AbortController();
    uploadAbortControllersRef.current[item.queueId] = controller;
    const draft = editionDrafts[item.editionId];

    setUploadingEditions((prev) => ({ ...prev, [item.editionId]: true }));
    setUploadProgress((prev) => ({ ...prev, [item.editionId]: 0 }));
    setBuildErrors((prev) => ({ ...prev, [item.editionId]: null }));
    setDropQueue((prev) =>
      prev.map((q) =>
        q.queueId === item.queueId
          ? {
              ...q,
              status: 'uploading',
              progress: 0,
              loadedBytes: 0,
              totalBytes: item.file.size,
              error: null,
            }
          : q
      )
    );

    try {
      await api.uploadEditionBuild(adminToken, selectedGameId, item.editionId, {
        file: item.file,
        version: draft?.version || '1.0.0',
        releaseDate: draft?.releaseDate || new Date().toISOString().slice(0, 10),
        releaseNotes: draft?.releaseNotes || '',
        availability: draft?.availability || 'available',
        priceKsh: Number(draft?.priceKsh ?? 0),
        signal: controller.signal,
        onProgress: (percent, loadedBytes, totalBytes) => {
          setUploadProgress((prev) => ({ ...prev, [item.editionId]: percent }));
          setDropQueue((prev) =>
            prev.map((q) =>
              q.queueId === item.queueId
                ? { ...q, progress: percent, loadedBytes, totalBytes }
                : q
            )
          );
        },
      });

      setDropQueue((prev) =>
        prev.map((q) =>
          q.queueId === item.queueId
            ? {
                ...q,
                status: 'completed',
                progress: 100,
                loadedBytes: item.file.size,
                totalBytes: item.file.size,
                error: null,
              }
            : q
        )
      );
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Build upload failed.';
      const wasCancelled = controller.signal.aborted || msg === 'Build upload cancelled.';
      setDropQueue((prev) =>
        prev.map((q) =>
          q.queueId === item.queueId
            ? {
                ...q,
                status: wasCancelled ? 'cancelled' : 'failed',
                error: msg,
              }
            : q
        )
      );
      if (!wasCancelled) {
        setBuildErrors((prev) => ({ ...prev, [item.editionId]: msg }));
      }
      return false;
    } finally {
      delete uploadAbortControllersRef.current[item.queueId];
      setUploadingEditions((prev) => ({ ...prev, [item.editionId]: false }));
    }
  }

  async function handleUploadQueuedBatch(targetIds?: string[]) {
    if (!adminToken || !selectedGameId) return;
    setDropZoneError(null);
    setErrorMsg(null);
    setFeedback(null);

    const eligible = dropQueue.filter((item) => {
      if (targetIds && !targetIds.includes(item.queueId)) return false;
      return item.status === 'queued' || item.status === 'failed' || item.status === 'cancelled';
    });

    if (eligible.length === 0) return;

    const seenTargets = new Map<EditionKey, string>();
    const duplicateIds = new Set<string>();
    for (const item of eligible) {
      if (uploadingEditions[item.editionId]) {
        duplicateIds.add(item.queueId);
        continue;
      }
      if (seenTargets.has(item.editionId)) {
        duplicateIds.add(item.queueId);
      } else {
        seenTargets.set(item.editionId, item.queueId);
      }
    }

    if (duplicateIds.size > 0) {
      setDropQueue((prev) =>
        prev.map((q) =>
          duplicateIds.has(q.queueId)
            ? {
                ...q,
                status: 'failed',
                error: `Edition "${EDITION_BUILD_META[q.editionId].heading}" already has an upload in this batch. Choose another edition.`,
              }
            : q
        )
      );
    }

    const runnable = eligible.filter((item) => !duplicateIds.has(item.queueId));
    if (runnable.length === 0) return;

    const results = await Promise.allSettled(
      runnable.map((item) => executeSingleQueuedUpload(item))
    );

    const successCount = results.filter(
      (r) => r.status === 'fulfilled' && r.value === true
    ).length;

    if (successCount > 0) {
      await loadOverview(adminToken, true);
      onCatalogMutated();
      setFeedback(
        `Uploaded ${successCount} private build${successCount === 1 ? '' : 's'} to Cloudflare R2.`
      );
    }
  }

  async function handleDeleteBuild(editionId: EditionKey) {
    if (!adminToken || !selectedGameId) return;
    setDeletingBuildId(editionId);
    setBuildErrors((prev) => ({ ...prev, [editionId]: null }));
    setErrorMsg(null);
    setFeedback(null);

    try {
      await api.deleteEditionBuild(adminToken, selectedGameId, editionId);
      setConfirmDeleteBuildId(null);
      setStagedBuildFiles((prev) => ({ ...prev, [editionId]: null }));
      await loadOverview(adminToken);
      onCatalogMutated();
      setFeedback(
        `Deleted private build from Cloudflare R2 for ${EDITION_BUILD_META[editionId].heading}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete build.';
      setBuildErrors((prev) => ({ ...prev, [editionId]: msg }));
      setErrorMsg(msg);
    } finally {
      setDeletingBuildId(null);
    }
  }

  async function handlePublishAnnouncement(e: FormEvent) {
    e.preventDefault();
    if (!adminToken) return;
    setErrorMsg(null);
    setFeedback(null);
    try {
      await api.createAnnouncement(adminToken, {
        title: annTitle,
        category: annCat,
        body: annBody,
        pinned: annPinned,
      });
      setAnnTitle('');
      setAnnBody('');
      setAnnPinned(false);
      await loadOverview(adminToken);
      onCatalogMutated();
      setFeedback('Announcement published to storefront.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not publish announcement.');
    }
  }

  async function handleDeleteAnnouncement(id: string) {
    if (!adminToken) return;
    try {
      await api.deleteAnnouncement(adminToken, id);
      await loadOverview(adminToken);
      onCatalogMutated();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete announcement.');
    }
  }

  async function handleTicketStatus(id: string, nextStatus: 'open' | 'in-review' | 'resolved') {
    if (!adminToken) return;
    try {
      await api.updateTicketStatus(adminToken, id, nextStatus);
      await loadOverview(adminToken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update ticket.');
    }
  }

  if (!adminToken) {
    const isClaimFlow = status && !status.envPasscodeConfigured && !status.claimed;
    return (
      <div className="mx-auto max-w-md px-4 py-16 sm:px-6">
        <div className="samcorp-surface-elevated rounded-2xl p-6 sm:p-8">
          <div className="mb-5 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.12] bg-zinc-900">
              <Lock className="h-5 w-5 text-zinc-200" />
            </div>
            <div>
              <h1 className="font-display text-xl font-semibold text-white">
                {isClaimFlow ? 'Claim Admin Access' : 'Admin Console Sign In'}
              </h1>
              <p className="text-xs text-zinc-400">
                {isClaimFlow
                  ? 'First-run setup: choose an Admin passcode (min 8 chars).'
                  : 'Enter your server-verified SAMCORP Admin passcode.'}
              </p>
            </div>
          </div>

          {authError && (
            <div className="mb-4 rounded-lg border border-red-900/70 bg-red-950/40 px-3.5 py-2.5 text-xs text-red-200">
              {authError}
            </div>
          )}

          <form onSubmit={handleAdminAuth} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-300" htmlFor="admin-pass">
                {isClaimFlow ? 'New Admin Passcode' : 'Admin Passcode'}
              </label>
              <input
                id="admin-pass"
                type="password"
                required
                minLength={isClaimFlow ? 8 : 1}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="••••••••••••"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 focus:border-zinc-500 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={authLoading}
              className="min-h-[44px] w-full rounded-lg bg-zinc-100 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-white disabled:opacity-50"
            >
              {authLoading
                ? 'Verifying...'
                : isClaimFlow
                  ? 'Set Admin Passcode & Enter'
                  : 'Unlock Admin Dashboard'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const gameStoreItems = overview?.games.filter((g) => (g.storeChannel || 'games') === 'games') || [];
  const appStoreItems = overview?.games.filter((g) => g.storeChannel === 'apps') || [];
  const filteredCatalogGames =
    storeFilter === 'all'
      ? overview?.games || []
      : storeFilter === 'apps'
        ? appStoreItems
        : gameStoreItems;
  const selectedGame = overview?.games.find((g) => g.id === selectedGameId) || null;

  function handleStoreFilterChange(nextFilter: AdminStoreFilter) {
    setStoreFilter(nextFilter);
    if (!overview) return;
    const nextList =
      nextFilter === 'all'
        ? overview.games
        : nextFilter === 'apps'
          ? appStoreItems
          : gameStoreItems;
    if (nextList.length > 0 && !nextList.some((g) => g.id === selectedGameId)) {
      syncEditorWithGame(nextList[0]);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8 pb-20 sm:px-6">
      <div className="flex flex-col gap-4 border-b border-white/[0.08] pb-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-xs text-zinc-400">SAMCORP Interactive · Operations &amp; Publishing</div>
          <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-white">
            SAMCORP Admin Console
          </h1>
          <p className="mt-1 text-xs text-zinc-400">
            Manage Game Store and App Store listings, pricing, private Windows/Android builds,
            versions, orders, and announcements.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => {
              setChangePasscodeOpen((prev) => !prev);
              setPasscodeError(null);
            }}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/[0.12] bg-[#111115] px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/[0.25] hover:bg-zinc-900"
          >
            <KeyRound className="h-3.5 w-3.5" />
            {changePasscodeOpen ? 'Close Passcode Settings' : 'Change Passcode'}
          </button>

          <button
            type="button"
            onClick={onAdminLogout}
            className="min-h-[40px] rounded-lg border border-white/[0.12] px-4 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-900"
          >
            Lock Admin Session
          </button>
        </div>
      </div>

      {overview && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="samcorp-surface rounded-xl p-4">
            <div className="text-[11px] text-zinc-400">Catalog Titles (Games / Apps)</div>
            <div className="mt-1 font-mono text-xl font-semibold text-white tabular-nums">
              {overview.games.length}{' '}
              <span className="text-xs font-normal text-zinc-400">
                ({gameStoreItems.length}G · {appStoreItems.length}A)
              </span>
            </div>
          </div>
          <div className="samcorp-surface rounded-xl p-4">
            <div className="text-[11px] text-zinc-400">Registered Customers</div>
            <div className="mt-1 font-mono text-xl font-semibold text-white tabular-nums">
              {overview.customers.length}
            </div>
          </div>
          <div className="samcorp-surface rounded-xl p-4">
            <div className="text-[11px] text-zinc-400">Total Orders</div>
            <div className="mt-1 font-mono text-xl font-semibold text-white tabular-nums">
              {overview.orders.length}
            </div>
          </div>
          <div className="samcorp-surface rounded-xl p-4">
            <div className="text-[11px] text-zinc-400">Private R2 Storage</div>
            <div
              className={`mt-1 font-mono text-sm font-semibold ${
                overview.storageStatus?.connected ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {overview.storageStatus?.connected ? 'Connected' : 'Not Connected'}
            </div>
          </div>
        </div>
      )}

      {changePasscodeOpen && (
        <section
          aria-label="Change Admin Passcode"
          className="space-y-4 rounded-xl border border-zinc-800 bg-[#121216] p-5 sm:p-6"
        >
          <div className="flex flex-col gap-2 border-b border-zinc-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-zinc-100">
                Change Admin Passcode
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                Verify your current passcode to rotate admin authentication credentials cleanly.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 self-start rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 font-mono text-[11px] text-zinc-300">
              Source:{' '}
              {status?.passcodeSource === 'cloudflare-secret-api'
                ? 'Cloudflare Secret API'
                : status?.passcodeSource === 'dotenv'
                  ? 'Local .env'
                  : status?.passcodeSource === 'host-env'
                    ? 'Host Secret (ADMIN_PASSCODE)'
                    : status?.passcodeSource === 'database'
                      ? 'Stored Credential Hash'
                      : 'Server Verified'}
            </span>
          </div>

          {passcodeError && (
            <div className="rounded-lg border border-red-900/70 bg-red-950/40 px-3.5 py-2.5 text-xs text-red-200">
              {passcodeError}
            </div>
          )}

          {passcodeNotice && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                passcodeNotice.requiresHostSecretSync
                  ? 'border-amber-800/70 bg-amber-950/30 text-amber-200'
                  : 'border-emerald-900/70 bg-emerald-950/30 text-emerald-200'
              }`}
            >
              {passcodeNotice.message}
            </div>
          )}

          <form
            onSubmit={handleChangePasscode}
            className="grid grid-cols-1 gap-4 sm:grid-cols-3"
          >
            <div>
              <label
                htmlFor="admin-current-passcode"
                className="mb-1.5 block text-xs font-medium text-zinc-300"
              >
                Current Passcode
              </label>
              <input
                id="admin-current-passcode"
                type="password"
                required
                autoComplete="current-password"
                value={currentPasscodeInput}
                onChange={(e) => setCurrentPasscodeInput(e.target.value)}
                placeholder="••••••••••••"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:border-zinc-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="admin-new-passcode"
                className="mb-1.5 block text-xs font-medium text-zinc-300"
              >
                New Passcode (min 8 chars)
              </label>
              <input
                id="admin-new-passcode"
                type="password"
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                value={newPasscodeInput}
                onChange={(e) => setNewPasscodeInput(e.target.value)}
                placeholder="••••••••••••"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:border-zinc-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="admin-confirm-passcode"
                className="mb-1.5 block text-xs font-medium text-zinc-300"
              >
                Confirm New Passcode
              </label>
              <input
                id="admin-confirm-passcode"
                type="password"
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                value={confirmPasscodeInput}
                onChange={(e) => setConfirmPasscodeInput(e.target.value)}
                placeholder="••••••••••••"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:border-zinc-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-3">
              <button
                type="button"
                disabled={cfVerifyLoading}
                onClick={handleVerifyCloudflareManagement}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${cfVerifyLoading ? 'animate-spin' : ''}`} />
                {cfVerifyLoading ? 'Checking Cloudflare API...' : 'Verify Cloudflare Management'}
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setChangePasscodeOpen(false);
                    setCurrentPasscodeInput('');
                    setNewPasscodeInput('');
                    setConfirmPasscodeInput('');
                    setPasscodeError(null);
                  }}
                  className="min-h-[38px] rounded-lg border border-zinc-700 px-3.5 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={passcodeUpdating}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-zinc-100 px-4 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  {passcodeUpdating ? 'Updating Passcode...' : 'Update Admin Passcode'}
                </button>
              </div>
            </div>
          </form>

          {cfVerifyReport && (
            <div
              className={`space-y-3 rounded-xl border p-4 text-xs ${
                cfVerifyReport.allPassed
                  ? 'border-emerald-900/70 bg-emerald-950/25 text-emerald-200'
                  : 'border-amber-800/70 bg-amber-950/25 text-amber-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                <span>
                  {cfVerifyReport.allPassed
                    ? `Cloudflare management integration verified for Worker "${cfVerifyReport.envVars.workerName}".`
                    : `Cloudflare management verification found configuration or permission issues.`}
                </span>
                <span className="font-mono text-[11px] opacity-80">
                  Worker: {cfVerifyReport.envVars.workerName}
                  {cfVerifyReport.envVars.workerNameMatchesWranglerToml
                    ? ' (matches wrangler.toml)'
                    : ' (mismatch vs samcorp-game-store)'}
                </span>
              </div>

              {cfVerifyReport.envVars.missingVars.length > 0 && (
                <div className="rounded-lg border border-red-900/60 bg-red-950/35 px-3 py-2 text-[11px] text-red-200">
                  Missing server env vars: {cfVerifyReport.envVars.missingVars.join(', ')}
                </div>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  {
                    label: '1. API Token Active',
                    ok: cfVerifyReport.checks.tokenVerify.ok,
                    detail: cfVerifyReport.checks.tokenVerify.ok
                      ? `Status: ${cfVerifyReport.checks.tokenVerify.tokenStatus || 'active'}`
                      : cfVerifyReport.checks.tokenVerify.error,
                  },
                  {
                    label: '2. Account Access',
                    ok: cfVerifyReport.checks.accountAccess.ok,
                    detail: cfVerifyReport.checks.accountAccess.ok
                      ? cfVerifyReport.checks.accountAccess.accountName || 'Account reachable'
                      : cfVerifyReport.checks.accountAccess.error,
                  },
                  {
                    label: '3. Worker Script Access',
                    ok: cfVerifyReport.checks.workerAccess.ok,
                    detail: cfVerifyReport.checks.workerAccess.ok
                      ? `"${cfVerifyReport.envVars.workerName}" reachable`
                      : cfVerifyReport.checks.workerAccess.error,
                  },
                  {
                    label: '4. Worker Secrets Scope',
                    ok: cfVerifyReport.checks.workerSecretsRead.ok,
                    detail: cfVerifyReport.checks.workerSecretsRead.ok
                      ? `ADMIN_PASSCODE present: ${cfVerifyReport.checks.workerSecretsRead.adminPasscodePresent ? 'Yes' : 'No'}`
                      : cfVerifyReport.checks.workerSecretsRead.error,
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className={`rounded-lg border px-3 py-2 ${
                      item.ok
                        ? 'border-emerald-800/60 bg-zinc-950/60 text-emerald-200'
                        : 'border-red-900/60 bg-zinc-950/60 text-red-200'
                    }`}
                  >
                    <div className="flex items-center justify-between font-medium">
                      <span>{item.label}</span>
                      <span className="font-mono text-[10px] uppercase">
                        {item.ok ? 'PASS' : 'FAIL'}
                      </span>
                    </div>
                    {item.detail && (
                      <p className="mt-1 break-words font-mono text-[10px] opacity-90">
                        {item.detail}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-lg border border-zinc-800 bg-[#121216] p-1">
        {(
          [
            { id: 'catalog', label: 'Catalog & Builds', icon: Gamepad2 },
            { id: 'orders', label: 'Orders & Customers', icon: ShoppingBag },
            { id: 'announcements', label: 'Announcements', icon: Megaphone },
            { id: 'tickets', label: 'Support Tickets', icon: LifeBuoy },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === item.id
                  ? 'bg-zinc-100 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {feedback && (
        <div className="rounded-lg border border-emerald-900/70 bg-emerald-950/30 px-4 py-3 text-xs text-emerald-200">
          {feedback}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-red-900/70 bg-red-950/40 px-4 py-3 text-xs text-red-200">
          {errorMsg}
        </div>
      )}

      {/* Tab 1: Catalog & Builds */}
      {tab === 'catalog' && overview && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-display text-lg font-semibold text-zinc-100">
                Catalog Titles ({filteredCatalogGames.length})
              </h2>

              <div
                className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-[#121216] p-1"
                role="group"
                aria-label="Filter catalog by store"
              >
                {(
                  [
                    { id: 'all', label: `All (${overview.games.length})` },
                    { id: 'games', label: `Game Store (${gameStoreItems.length})` },
                    { id: 'apps', label: `App Store (${appStoreItems.length})` },
                  ] as const
                ).map((scope) => (
                  <button
                    key={scope.id}
                    type="button"
                    onClick={() => handleStoreFilterChange(scope.id)}
                    className={`min-h-[32px] rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      storeFilter === scope.id
                        ? 'bg-zinc-100 text-zinc-950 font-semibold'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {scope.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                if (!showAddGame) {
                  const targetStore: StoreChannel = storeFilter === 'apps' ? 'apps' : 'games';
                  setNewStoreChannel(targetStore);
                  setNewCat(targetStore === 'apps' ? 'Productivity' : 'Action');
                }
                setShowAddGame((v) => !v);
              }}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-white whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              {showAddGame
                ? 'Cancel New Entry'
                : storeFilter === 'apps'
                  ? 'Add App'
                  : storeFilter === 'games'
                    ? 'Add Game'
                    : 'Add Game or App'}
            </button>
          </div>

          {showAddGame && (
            <form
              onSubmit={handleAddGame}
              className="grid grid-cols-1 gap-4 rounded-xl border border-zinc-800 bg-[#121216] p-6 sm:grid-cols-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2">
                <h3 className="font-display text-base font-semibold text-zinc-100">
                  {newStoreChannel === 'apps'
                    ? 'Add New Application to SAMCORP APP STORE'
                    : 'Add New Game to SAMCORP GAME STORE'}
                </h3>
                <div className="flex items-center gap-2">
                  <label htmlFor="new-store-channel" className="text-xs text-zinc-400">
                    Target Store
                  </label>
                  <select
                    id="new-store-channel"
                    value={newStoreChannel}
                    onChange={(e) => {
                      const nextStore = e.target.value as StoreChannel;
                      setNewStoreChannel(nextStore);
                      setNewCat(nextStore === 'apps' ? 'Productivity' : 'Action');
                    }}
                    className="rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-100"
                  >
                    <option value="games">Game Store</option>
                    <option value="apps">App Store</option>
                  </select>
                </div>
              </div>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder={newStoreChannel === 'apps' ? 'Application Name' : 'Game Title'}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100"
              />
              <input
                type="text"
                value={newSubtitle}
                onChange={(e) => setNewSubtitle(e.target.value)}
                placeholder={
                  newStoreChannel === 'apps'
                    ? 'Subtitle (e.g. Windows .zip · Android .apk)'
                    : 'Subtitle'
                }
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100"
              />
              <input
                type="text"
                required
                value={newDev}
                onChange={(e) => setNewDev(e.target.value)}
                placeholder={newStoreChannel === 'apps' ? 'Developer / Publisher' : 'Developer Studio'}
                className="rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={newCat}
                  onChange={(e) => setNewCat(e.target.value as CatalogCategory)}
                  className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100"
                >
                  {(newStoreChannel === 'apps' ? APP_CATEGORIES : GAME_CATEGORIES).map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0}
                  value={newPrice}
                  onChange={(e) => setNewPrice(Number(e.target.value))}
                  placeholder="Base Price Units"
                  className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2.5 font-mono text-sm text-zinc-100"
                />
              </div>
              <input
                type="text"
                value={newCover}
                onChange={(e) => setNewCover(e.target.value)}
                placeholder="Optional Cover Image URL (or upload cover & gallery images after creating)"
                className="sm:col-span-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100"
              />
              <textarea
                rows={3}
                required
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder={
                  newStoreChannel === 'apps'
                    ? 'Application description...'
                    : 'Game description...'
                }
                className="sm:col-span-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100"
              />
              <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2">
                <span className="text-xs text-zinc-400">
                  {newStoreChannel === 'apps'
                    ? 'New App Store entries start as Upcoming until you mark an edition Available or upload a .zip/.apk build.'
                    : 'New Game Store entries start with Windows Lite & Full enabled.'}
                </span>
                <button
                  type="submit"
                  className="min-h-[42px] rounded-lg bg-zinc-100 px-5 py-2 text-xs font-semibold text-zinc-950 hover:bg-white"
                >
                  {newStoreChannel === 'apps' ? 'Create App Entry' : 'Create Game Entry'}
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Catalog Selector List */}
            <div className="space-y-2 lg:col-span-4">
              {filteredCatalogGames.length === 0 ? (
                <div className="rounded-xl border border-zinc-800 bg-[#121216] p-5 text-xs text-zinc-400">
                  No catalog entries in this store filter yet. Click the Add button above to create one.
                </div>
              ) : (
                filteredCatalogGames.map((g) => (
                  <div
                    key={g.id}
                    className={`flex items-center justify-between gap-2 rounded-xl border p-3.5 transition-colors ${
                      selectedGameId === g.id
                        ? 'border-zinc-300 bg-zinc-900'
                        : 'border-zinc-800 bg-[#121216] hover:border-zinc-700'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => syncEditorWithGame(g)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate font-display text-sm font-semibold text-zinc-100">
                        {g.title}
                      </div>
                      <div className="truncate text-xs text-zinc-400">
                        {g.storeChannel === 'apps' ? 'App Store' : 'Game Store'} · {g.category} ·{' '}
                        {g.developer}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteGame(g)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-500 hover:bg-red-950/50 hover:text-red-300"
                      title={`Delete ${g.title}`}
                      aria-label={`Delete ${g.title}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Selected Catalog Item Editor & Separate Build Management */}
            {selectedGame && (
              <div className="space-y-6 lg:col-span-8">
                {/* 1. Storefront Metadata & Media Editor */}
                <form
                  onSubmit={handleSaveGame}
                  className="space-y-6 rounded-xl border border-zinc-800 bg-[#121216] p-6"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-4">
                    <div>
                      <h3 className="font-display text-lg font-semibold text-zinc-100">
                        Edit {selectedGame.title} — Storefront Metadata
                      </h3>
                      <p className="mt-0.5 text-xs text-zinc-400">
                        {editStoreChannel === 'apps' ? 'SAMCORP App Store' : 'SAMCORP Game Store'} ·
                        Catalogue descriptions, cover art, screenshots, trailer links, and changelog
                        notes.
                      </p>
                    </div>
                    <button
                      type="submit"
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-white"
                    >
                      <Save className="h-4 w-4" />
                      Save Metadata
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs text-zinc-400">Title</label>
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-zinc-400">Subtitle</label>
                      <input
                        type="text"
                        value={editSubtitle}
                        onChange={(e) => setEditSubtitle(e.target.value)}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs text-zinc-400">Storefront</label>
                      <select
                        value={editStoreChannel}
                        onChange={(e) => {
                          const nextStore = e.target.value as StoreChannel;
                          setEditStoreChannel(nextStore);
                          if (
                            nextStore === 'apps' &&
                            !(APP_CATEGORIES as readonly string[]).includes(editCategory)
                          ) {
                            setEditCategory('Productivity');
                          } else if (
                            nextStore === 'games' &&
                            !(GAME_CATEGORIES as readonly string[]).includes(editCategory)
                          ) {
                            setEditCategory('Action');
                          }
                        }}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
                      >
                        <option value="games">Game Store</option>
                        <option value="apps">App Store</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-zinc-400">Developer</label>
                      <input
                        type="text"
                        value={editDeveloper}
                        onChange={(e) => setEditDeveloper(e.target.value)}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-zinc-400">Category</label>
                      <select
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value as CatalogCategory)}
                        className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
                      >
                        <optgroup label="Game Store Categories">
                          {GAME_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label="App Store Categories">
                          {APP_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs text-zinc-400">Short Summary</label>
                    <textarea
                      rows={2}
                      value={editShortDesc}
                      onChange={(e) => setEditShortDesc(e.target.value)}
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs text-zinc-400">Full Description</label>
                    <textarea
                      rows={3}
                      value={editFullDesc}
                      onChange={(e) => setEditFullDesc(e.target.value)}
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
                    />
                  </div>

                  {/* Visual Item Images Manager (Cover + Gallery Screenshots) */}
                  <div className="space-y-5 rounded-xl border border-zinc-800/90 bg-zinc-950/60 p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-3">
                      <div>
                        <h4 className="font-display text-sm font-semibold text-zinc-100">
                          Item Images &amp; Product Ad Creatives
                        </h4>
                        <p className="mt-0.5 text-xs text-zinc-400">
                          Upload, edit, reorder, or remove cover art, gallery screenshots, and
                          promotional Product Ad Creatives (PNG, JPEG, WebP, or AVIF up to 10 MB).
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 font-mono text-[11px] text-zinc-300 tabular-nums">
                          {editScreenshots.length} gallery{' '}
                          {editScreenshots.length === 1 ? 'image' : 'images'}
                        </span>
                        <button
                          type="button"
                          disabled={imageUploadBusy}
                          onClick={() =>
                            setCreativeEditorState({
                              open: true,
                              initialImageSrc: editCoverImage || null,
                              initialRole: 'screenshot',
                              sourceGalleryUrl: null,
                            })
                          }
                          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white disabled:opacity-50 whitespace-nowrap"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          Create Ad Creative
                        </button>
                      </div>
                    </div>

                    {imageManagerError && (
                      <div className="flex items-start justify-between gap-3 rounded-lg border border-red-900/70 bg-red-950/40 px-3.5 py-2.5 text-xs text-red-200">
                        <span>{imageManagerError}</span>
                        <button
                          type="button"
                          onClick={() => setImageManagerError(null)}
                          className="shrink-0 text-red-300 hover:text-white"
                          aria-label="Dismiss image error"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    {/* Cover / Hero Image */}
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-12 sm:items-center">
                      <div className="sm:col-span-5">
                        <div className="aspect-video overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
                          <GameCover
                            src={editCoverImage || `svg:${editTitle || selectedGame.title}`}
                            alt={`${editTitle || selectedGame.title} cover preview`}
                            title={editTitle || selectedGame.title}
                            gameId={selectedGame.id}
                            className="h-full w-full object-cover"
                          />
                        </div>
                      </div>

                      <div className="space-y-3 sm:col-span-7">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-zinc-200">
                            Cover / Hero Image
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={imageUploadBusy}
                              onClick={() =>
                                setCreativeEditorState({
                                  open: true,
                                  initialImageSrc: editCoverImage || selectedGame.coverImage || null,
                                  initialRole: 'cover',
                                  sourceGalleryUrl: null,
                                })
                              }
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-zinc-800 disabled:opacity-50"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit / Ad Creative
                            </button>

                            <label
                              className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-white ${
                                imageUploadBusy ? 'pointer-events-none opacity-50' : ''
                              }`}
                            >
                              <Upload className="h-3.5 w-3.5" />
                              {imageUploadBusy ? 'Uploading...' : 'Upload Cover'}
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp,image/avif"
                                disabled={imageUploadBusy}
                                onChange={handleUploadCoverFile}
                                className="sr-only"
                              />
                            </label>

                            {editCoverImage.trim() !== '' && (
                              <button
                                type="button"
                                disabled={imageUploadBusy || removingImageKey === 'cover'}
                                onClick={handleRemoveCoverImage}
                                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-red-900/70 bg-red-950/30 px-3 py-1.5 text-xs font-medium text-red-200 transition-colors hover:bg-red-950/60 disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                {removingImageKey === 'cover' ? 'Removing...' : 'Remove Cover'}
                              </button>
                            )}
                          </div>
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] text-zinc-400">
                            Cover Image URL (leave blank for default SAMCORP SVG art)
                          </label>
                          <input
                            type="text"
                            value={editCoverImage}
                            onChange={(e) => setEditCoverImage(e.target.value)}
                            placeholder="https://... or /assets/... or /api/media/..."
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Gallery / Screenshots Grid */}
                    <div className="space-y-3 border-t border-zinc-800/80 pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-zinc-200">
                          Gallery &amp; Product Ad Creatives
                        </span>
                        <label
                          className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:bg-zinc-800 ${
                            imageUploadBusy ? 'pointer-events-none opacity-50' : ''
                          }`}
                        >
                          <ImagePlus className="h-3.5 w-3.5" />
                          {imageUploadBusy ? 'Uploading...' : 'Add Images from Device'}
                          <input
                            type="file"
                            multiple
                            accept="image/png,image/jpeg,image/webp,image/avif"
                            disabled={imageUploadBusy}
                            onChange={handleUploadGalleryFiles}
                            className="sr-only"
                          />
                        </label>
                      </div>

                      {editScreenshots.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-zinc-800 bg-zinc-950/50 px-4 py-6 text-center text-xs text-zinc-400">
                          No gallery images added yet. Upload PNG, JPEG, WebP, or AVIF images, add
                          an image URL below, or click Create Ad Creative above.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
                          {editScreenshots.map((url, idx) => {
                            const isCover = editCoverImage === url;
                            const isRemoving = removingImageKey === url;
                            return (
                              <div
                                key={`${url}-${idx}`}
                                className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/70"
                              >
                                <div className="relative aspect-video overflow-hidden bg-zinc-950">
                                  <GameCover
                                    src={url}
                                    alt={`${editTitle || selectedGame.title} gallery image ${idx + 1}`}
                                    title={editTitle || selectedGame.title}
                                    gameId={selectedGame.id}
                                    className="h-full w-full object-cover"
                                  />
                                  {isCover && (
                                    <span className="absolute left-2 top-2 rounded bg-zinc-950/85 px-2 py-0.5 text-[10px] font-semibold text-zinc-100 ring-1 ring-white/20">
                                      Cover
                                    </span>
                                  )}
                                  {editScreenshots.length > 1 && (
                                    <div className="absolute right-2 top-2 flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={imageUploadBusy || idx === 0}
                                        onClick={() => handleReorderGalleryImage(idx, -1)}
                                        title="Move left"
                                        aria-label={`Move image ${idx + 1} left`}
                                        className="flex h-6 w-6 items-center justify-center rounded bg-zinc-950/85 text-zinc-200 ring-1 ring-white/15 hover:bg-zinc-900 disabled:opacity-35"
                                      >
                                        <ChevronLeft className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={
                                          imageUploadBusy || idx === editScreenshots.length - 1
                                        }
                                        onClick={() => handleReorderGalleryImage(idx, 1)}
                                        title="Move right"
                                        aria-label={`Move image ${idx + 1} right`}
                                        className="flex h-6 w-6 items-center justify-center rounded bg-zinc-950/85 text-zinc-200 ring-1 ring-white/15 hover:bg-zinc-900 disabled:opacity-35"
                                      >
                                        <ChevronRight className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-2">
                                  <button
                                    type="button"
                                    disabled={imageUploadBusy}
                                    onClick={() =>
                                      setCreativeEditorState({
                                        open: true,
                                        initialImageSrc: url,
                                        initialRole: 'screenshot',
                                        sourceGalleryUrl: url,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-zinc-100 transition-colors hover:bg-zinc-800 disabled:opacity-50"
                                  >
                                    <Pencil className="h-3 w-3" />
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    disabled={imageUploadBusy || isCover}
                                    onClick={() => handleSetGalleryAsCover(url)}
                                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white disabled:cursor-default disabled:opacity-50"
                                  >
                                    <Star className="h-3 w-3" />
                                    {isCover ? 'Cover' : 'Set Cover'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={imageUploadBusy || isRemoving}
                                    onClick={() => handleRemoveGalleryImage(url)}
                                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-red-300 transition-colors hover:bg-red-950/50 hover:text-red-200 disabled:opacity-50"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    {isRemoving ? '...' : 'Remove'}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Add Image by URL */}
                      <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                        <div className="relative flex-1">
                          <Link2 className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                          <input
                            type="text"
                            value={newGalleryImageUrl}
                            onChange={(e) => setNewGalleryImageUrl(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddGalleryImageUrl();
                              }
                            }}
                            placeholder="Add gallery image by URL (https://... or /assets/...)"
                            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 py-2 pl-9 pr-3 font-mono text-xs text-zinc-100 placeholder-zinc-600"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={imageUploadBusy || !newGalleryImageUrl.trim()}
                          onClick={handleAddGalleryImageUrl}
                          className="inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-zinc-800 disabled:opacity-50"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add Image URL
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs text-zinc-400">
                      Trailer / Preview Video URL (https://...)
                    </label>
                    <input
                      type="url"
                      value={editVideoUrl}
                      onChange={(e) => setEditVideoUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
                    />
                  </div>

                  {/* Publish Version Update Note */}
                  <div className="grid grid-cols-1 gap-3 border-t border-zinc-800 pt-5 sm:grid-cols-3">
                    <div className="sm:col-span-3">
                      <h4 className="font-display text-sm font-semibold text-zinc-100">
                        Log New Version Update Note (Optional)
                      </h4>
                    </div>
                    <input
                      type="text"
                      value={updateNoteVersion}
                      onChange={(e) => setUpdateNoteVersion(e.target.value)}
                      placeholder="e.g. 1.4.3"
                      className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100"
                    />
                    <input
                      type="text"
                      value={updateNoteSummary}
                      onChange={(e) => setUpdateNoteSummary(e.target.value)}
                      placeholder="Update changelog summary..."
                      className="sm:col-span-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100"
                    />
                  </div>
                </form>

                {/* 2. Separate BUILD MANAGEMENT Section */}
                <section
                  aria-label="Build Management"
                  className="space-y-5 rounded-xl border border-zinc-800 bg-[#121216] p-6"
                >
                  <div className="flex flex-col gap-3 border-b border-zinc-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <HardDrive className="h-4 w-4 text-zinc-300" />
                        <h3 className="font-display text-lg font-semibold uppercase tracking-wide text-zinc-100">
                          BUILD MANAGEMENT — {selectedGame.title}
                        </h3>
                      </div>
                      <p className="mt-1 text-xs text-zinc-400">
                        Upload and manage private game binaries outside public website assets
                        via Cloudflare R2 private storage.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div
                        className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap ${
                          overview.storageStatus?.connected
                            ? 'border-emerald-800/70 bg-emerald-950/30 text-emerald-200'
                            : 'border-amber-800/70 bg-amber-950/30 text-amber-200'
                        }`}
                      >
                        {overview.storageStatus?.connected ? (
                          <>
                            <ShieldCheck className="h-4 w-4 shrink-0" />
                            <span>R2 Configured: {overview.storageStatus.bucketName}</span>
                          </>
                        ) : (
                          <>
                            <ShieldAlert className="h-4 w-4 shrink-0" />
                            <span>R2 Storage Disconnected</span>
                          </>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={r2VerifyLoading}
                        onClick={handleVerifyR2Connection}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${r2VerifyLoading ? 'animate-spin' : ''}`} />
                        {r2VerifyLoading ? 'Testing R2...' : 'Test R2 Bucket'}
                      </button>
                    </div>
                  </div>

                  {r2VerifyResult && (
                    <div
                      className={`space-y-2.5 rounded-xl border px-4 py-3 text-xs ${
                        r2VerifyResult.allPassed
                          ? 'border-emerald-900/70 bg-emerald-950/25 text-emerald-200'
                          : 'border-red-900/70 bg-red-950/30 text-red-200'
                      }`}
                    >
                      <div className="font-semibold">
                        {r2VerifyResult.allPassed
                          ? `All 4 R2 integration checks passed for bucket "${r2VerifyResult.bucketName}".`
                          : `Cloudflare R2 integration check encountered an error on bucket "${r2VerifyResult.bucketName || 'unconfigured'}".`}
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                        {(
                          [
                            {
                              label: '1. Connect Bucket',
                              step: r2VerifyResult.steps?.connect ?? { ok: false, error: 'Status unavailable.' },
                            },
                            {
                              label: '2. Upload Test File',
                              step: r2VerifyResult.steps?.upload ?? { ok: false },
                            },
                            {
                              label: '3. Retrieve Signed URL',
                              step: r2VerifyResult.steps?.retrieve ?? { ok: false },
                            },
                            {
                              label: '4. Delete Test File',
                              step: r2VerifyResult.steps?.delete ?? { ok: false },
                            },
                          ] as const
                        ).map((item) => (
                          <div
                            key={item.label}
                            className="rounded-lg border border-zinc-800/80 bg-zinc-950/70 p-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-zinc-200">{item.label}</span>
                              <span
                                className={`font-mono text-[11px] ${
                                  item.step.ok ? 'text-emerald-300' : 'text-red-300'
                                }`}
                              >
                                {item.step.ok ? 'PASS' : 'FAIL'}
                              </span>
                            </div>
                            {item.step.error && (
                              <div className="mt-1 text-[11px] text-red-200/90">{item.step.error}</div>
                            )}
                          </div>
                        ))}
                      </div>
                      {!r2VerifyResult.allPassed && r2VerifyResult.diagnostics && (
                        <div className="rounded-lg border border-amber-800/60 bg-amber-950/30 px-3 py-2 text-[11px] text-amber-200">
                          <div className="font-semibold text-amber-100">Credential Diagnostics (Non-Secret)</div>
                          <ul className="mt-1 list-disc space-y-0.5 pl-4">
                            {!r2VerifyResult.diagnostics.accountIdValidHex32 && (
                              <li>
                                <code className="font-mono">R2_ACCOUNT_ID</code> length is{' '}
                                {r2VerifyResult.diagnostics.accountIdLength} (expected 32-char Cloudflare hex Account ID without URL/domain).
                              </li>
                            )}
                            {!r2VerifyResult.diagnostics.accessKeyIdValidHex32 && (
                              <li>
                                <code className="font-mono">R2_ACCESS_KEY_ID</code> length is{' '}
                                {r2VerifyResult.diagnostics.accessKeyIdLength} (expected 32-char hex R2 S3 Access Key ID).
                              </li>
                            )}
                            {r2VerifyResult.diagnostics.accessKeyIdMatchesAccountId && (
                              <li>
                                <code className="font-mono">R2_ACCESS_KEY_ID</code> matches{' '}
                                <code className="font-mono">R2_ACCOUNT_ID</code>. Paste the Access Key ID generated under R2 API Tokens, not your Account ID.
                              </li>
                            )}
                            {!r2VerifyResult.diagnostics.secretAccessKeyValidHex64 && (
                              <li>
                                <code className="font-mono">R2_SECRET_ACCESS_KEY</code> length is{' '}
                                {r2VerifyResult.diagnostics.secretAccessKeyLength} (expected 64-char hex R2 S3 Secret Access Key; verify you did not paste an Access Key ID or API Token value here).
                              </li>
                            )}
                            {r2VerifyResult.diagnostics.secretMatchesAccessKeyId && (
                              <li>
                                <code className="font-mono">R2_SECRET_ACCESS_KEY</code> matches{' '}
                                <code className="font-mono">R2_ACCESS_KEY_ID</code>. Paste the separate 64-character Secret Access Key from Cloudflare R2.
                              </li>
                            )}
                            {r2VerifyResult.diagnostics.secretMatchesAccountId && (
                              <li>
                                <code className="font-mono">R2_SECRET_ACCESS_KEY</code> matches{' '}
                                <code className="font-mono">R2_ACCOUNT_ID</code>. Paste the 64-character Secret Access Key from Cloudflare R2.
                              </li>
                            )}
                            {r2VerifyResult.diagnostics.hasSurroundingQuotesOrSpaces && (
                              <li>
                                One or more <code className="font-mono">R2_*</code> secrets contain surrounding quotes or extra whitespace.
                              </li>
                            )}
                            {r2VerifyResult.diagnostics.accountIdValidHex32 &&
                              r2VerifyResult.diagnostics.accessKeyIdValidHex32 &&
                              !r2VerifyResult.diagnostics.accessKeyIdMatchesAccountId &&
                              r2VerifyResult.diagnostics.secretAccessKeyValidHex64 &&
                              !r2VerifyResult.diagnostics.hasSurroundingQuotesOrSpaces && (
                                <li>
                                  Credential lengths match R2 format. Verify the R2 API Token has Object Read &amp; Write permissions for bucket{' '}
                                  <code className="font-mono">{r2VerifyResult.bucketName}</code> and belongs to the configured Account ID.
                                </li>
                              )}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Cloudflare R2 Private Storage Connection Notice */}
                  {overview.storageStatus && !overview.storageStatus.connected && (
                    <div className="rounded-xl border border-amber-900/70 bg-amber-950/25 p-4 text-xs text-amber-100">
                      <div className="font-semibold text-amber-200">
                        Private Cloud Storage Not Connected — Uploads Will Not Be Faked
                      </div>
                      <p className="mt-1 leading-relaxed text-amber-100/90">
                        Real build files are stored privately in Cloudflare R2 (never in{' '}
                        <code className="rounded bg-zinc-900 px-1 py-0.5 font-mono text-[11px]">
                          /public
                        </code>
                        ). To enable live binary uploads and signed 5-minute R2 download links,
                        configure these server environment variables in{' '}
                        <code className="rounded bg-zinc-900 px-1 py-0.5 font-mono text-[11px]">
                          .env
                        </code>{' '}
                        and restart the server:
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-2 font-mono text-[11px]">
                        {overview.storageStatus.missingVars.map((envVar) => (
                          <span
                            key={envVar}
                            className="rounded border border-amber-700/70 bg-zinc-950 px-2 py-1 text-amber-200"
                          >
                            {envVar}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Multi-File Drag-and-Drop Concurrent R2 Upload Zone */}
                  <div className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-950 p-5">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h4 className="font-display text-sm font-semibold uppercase tracking-wide text-zinc-100">
                          Batch Build Dropzone — Simultaneous R2 Upload
                        </h4>
                        <p className="mt-0.5 text-xs text-zinc-400">
                          Drag and drop multiple Windows (.zip) and Android (.apk) builds together to upload them simultaneously with per-file progress tracking.
                        </p>
                      </div>
                      {dropQueue.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2">
                          {dropQueue.some((q) => q.status === 'completed') && (
                            <button
                              type="button"
                              onClick={() =>
                                setDropQueue((prev) =>
                                  prev.filter((q) => q.status !== 'completed')
                                )
                              }
                              className="min-h-[34px] rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
                            >
                              Clear Completed
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={
                              !dropQueue.some(
                                (q) =>
                                  q.status === 'queued' ||
                                  q.status === 'failed' ||
                                  q.status === 'cancelled'
                              )
                            }
                            onClick={() => handleUploadQueuedBatch()}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <Upload className="h-3.5 w-3.5" />
                            Upload All Queued ({dropQueue.filter((q) => q.status === 'queued' || q.status === 'failed' || q.status === 'cancelled').length})
                          </button>
                        </div>
                      )}
                    </div>

                    <div
                      onDragEnter={handleDropZoneDragOver}
                      onDragOver={handleDropZoneDragOver}
                      onDragLeave={handleDropZoneDragLeave}
                      onDrop={handleDropZoneDrop}
                      className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-7 text-center transition-colors ${
                        dropZoneActive
                          ? 'border-zinc-300 bg-zinc-900/80'
                          : 'border-zinc-700 bg-[#121216] hover:border-zinc-500'
                      }`}
                    >
                      <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-950 text-zinc-200">
                        <CloudUpload className="h-5 w-5" />
                      </div>
                      <p className="mt-3 text-sm font-medium text-zinc-100">
                        {dropZoneActive
                          ? 'Drop build files to add them to the R2 upload queue'
                          : 'Drag & drop multiple Windows (.zip) or Android (.apk) build files here'}
                      </p>
                      <p className="mt-1 text-xs text-zinc-400">
                        Filenames containing &ldquo;lite&rdquo;/&ldquo;demo&rdquo; or &ldquo;full&rdquo; auto-map to the matching edition tier. Max 2 GB per browser upload.
                      </p>
                      <label className="mt-4 inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-100 hover:border-zinc-500 hover:bg-zinc-800">
                        <FileArchive className="h-3.5 w-3.5" />
                        <span>Select Multiple Build Files</span>
                        <input
                          type="file"
                          multiple
                          accept=".zip,.apk"
                          className="sr-only"
                          onChange={(ev) => {
                            if (ev.target.files) {
                              enqueueBuildFiles(ev.target.files);
                            }
                            ev.target.value = '';
                          }}
                        />
                      </label>
                    </div>

                    {dropZoneError && (
                      <div className="flex items-start gap-2 rounded-lg border border-amber-800/70 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{dropZoneError}</span>
                      </div>
                    )}

                    {dropQueue.length > 0 && (
                      <div className="space-y-2.5">
                        {dropQueue.map((item) => {
                          const compatibleEditions = getCompatibleEditionsForFile(item.file.name);
                          const isBusy = item.status === 'uploading';
                          const isDone = item.status === 'completed';
                          const isError = item.status === 'failed';
                          const isCancelled = item.status === 'cancelled';

                          return (
                            <div
                              key={item.queueId}
                              className={`space-y-2 rounded-xl border p-3.5 ${
                                isDone
                                  ? 'border-emerald-900/70 bg-emerald-950/15'
                                  : isError
                                    ? 'border-red-900/70 bg-red-950/20'
                                    : 'border-zinc-800 bg-[#121216]'
                              }`}
                            >
                              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    <FileArchive className="h-4 w-4 shrink-0 text-zinc-300" />
                                    <span className="truncate font-mono text-xs font-semibold text-zinc-100">
                                      {item.file.name}
                                    </span>
                                    <span className="shrink-0 font-mono text-[11px] text-zinc-400 tabular-nums">
                                      ({formatCompactSize(item.file.size)})
                                    </span>
                                  </div>
                                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                                    <span
                                      className={`inline-flex items-center gap-1 font-medium ${
                                        isDone
                                          ? 'text-emerald-300'
                                          : isError
                                            ? 'text-red-300'
                                            : isCancelled
                                              ? 'text-amber-300'
                                              : isBusy
                                                ? 'text-zinc-200'
                                                : 'text-zinc-400'
                                      }`}
                                    >
                                      {isDone && <CheckCircle2 className="h-3.5 w-3.5" />}
                                      {isDone
                                        ? 'Stored privately in R2'
                                        : isBusy
                                          ? `Uploading to R2 (${item.progress}%)`
                                          : isError
                                            ? 'Upload failed'
                                            : isCancelled
                                              ? 'Upload cancelled'
                                              : 'Queued for R2 upload'}
                                    </span>
                                    <span className="font-mono text-zinc-500 tabular-nums">
                                      {formatCompactSize(item.loadedBytes)} /{' '}
                                      {formatCompactSize(item.totalBytes)}
                                    </span>
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <select
                                    aria-label={`Target edition for ${item.file.name}`}
                                    disabled={isBusy || isDone}
                                    value={item.editionId}
                                    onChange={(e) =>
                                      handleQueueTargetChange(
                                        item.queueId,
                                        e.target.value as EditionKey
                                      )
                                    }
                                    className="min-h-[34px] rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-100 disabled:opacity-60"
                                  >
                                    {compatibleEditions.map((edKey) => (
                                      <option key={edKey} value={edKey}>
                                        {EDITION_BUILD_META[edKey].heading}
                                      </option>
                                    ))}
                                  </select>

                                  {(item.status === 'queued' || isError || isCancelled) && (
                                    <button
                                      type="button"
                                      onClick={() => handleUploadQueuedBatch([item.queueId])}
                                      className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-zinc-600 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-800"
                                    >
                                      <Upload className="h-3 w-3" />
                                      {isError || isCancelled ? 'Retry' : 'Upload'}
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => handleCancelOrRemoveQueueItem(item)}
                                    title={isBusy ? 'Cancel active upload' : 'Remove from queue'}
                                    className={`inline-flex min-h-[34px] items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium ${
                                      isBusy
                                        ? 'border-red-900/70 bg-red-950/50 text-red-200 hover:bg-red-900/60'
                                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                                    }`}
                                  >
                                    <X className="h-3.5 w-3.5" />
                                    {isBusy ? 'Cancel' : 'Remove'}
                                  </button>
                                </div>
                              </div>

                              {/* Individual File Progress Bar */}
                              <div className="space-y-1">
                                <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
                                  <div
                                    className={`h-full transition-all duration-150 ${
                                      isDone
                                        ? 'bg-emerald-400'
                                        : isError
                                          ? 'bg-red-400'
                                          : isCancelled
                                            ? 'bg-amber-400'
                                            : 'bg-zinc-200'
                                    }`}
                                    style={{ width: `${item.progress}%` }}
                                  />
                                </div>
                                {item.error && (
                                  <div className="text-[11px] text-red-200">{item.error}</div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* 4 Edition Build Cards */}
                  <div className="space-y-4">
                    {(['windows-lite', 'windows-full', 'android-lite', 'android-full'] as EditionKey[]).map(
                      (editionKey) => {
                        const ed = selectedGame.editions.find((item) => item.id === editionKey);
                        if (!ed) return null;

                        const meta = EDITION_BUILD_META[ed.id];
                        const draft = editionDrafts[ed.id] || {
                          priceKsh: ed.priceKsh,
                          version: ed.version,
                          releaseDate: ed.releaseDate || 'TBA',
                          releaseNotes: ed.releaseNotes || '',
                          availability: ed.availability,
                          fileSizeLabel: ed.fileSizeLabel,
                        };
                        const stagedFile = stagedBuildFiles[ed.id] || null;
                        const isUploading = Boolean(uploadingEditions[ed.id]);
                        const isSaving = savingBuildId === ed.id;
                        const progressPct = uploadProgress[ed.id] ?? 0;
                        const buildError = buildErrors[ed.id];

                        return (
                          <div
                            key={ed.id}
                            className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-950 p-5"
                          >
                            {/* Build Header */}
                            <div className="flex flex-col gap-2 border-b border-zinc-800/80 pb-3 sm:flex-row sm:items-center sm:justify-between">
                              <div className="flex items-center gap-2.5">
                                {ed.platform === 'Windows' ? (
                                  <Monitor className="h-4 w-4 text-zinc-300" />
                                ) : (
                                  <Smartphone className="h-4 w-4 text-zinc-300" />
                                )}
                                <div>
                                  <h4 className="font-display text-sm font-semibold text-zinc-100">
                                    {meta.heading}
                                  </h4>
                                  <div className="text-[11px] text-zinc-400">
                                    {meta.tierTag} ·{' '}
                                    {draft.priceKsh === 0
                                      ? 'FREE DEMO (No payment required)'
                                      : `${formatUsdPrice(Number(draft.priceKsh || 0), paymentCapabilities?.paypalKesPerUsd, { includeCurrencyCode: true })} (Verified purchase required)`}
                                  </div>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                <span
                                  className={`rounded border px-2 py-0.5 font-medium ${
                                    draft.availability === 'available'
                                      ? 'border-zinc-600 bg-zinc-900 text-zinc-100'
                                      : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                                  }`}
                                >
                                  {draft.availability === 'available'
                                    ? 'Status: Available'
                                    : 'Status: Coming Soon'}
                                </span>
                                <span
                                  className={`rounded border px-2 py-0.5 font-mono ${
                                    ed.hasUploadedBuild && ed.storageProvider === 'cloudflare-r2'
                                      ? 'border-emerald-800/70 bg-emerald-950/30 text-emerald-200'
                                      : 'border-zinc-800 bg-zinc-950 text-zinc-400'
                                  }`}
                                >
                                  {ed.hasUploadedBuild && ed.storageProvider === 'cloudflare-r2'
                                    ? 'Private R2 Stored'
                                    : 'No Private File'}
                                </span>
                              </div>
                            </div>

                            {/* Stored Private File Telemetry */}
                            <div className="grid grid-cols-1 gap-2 rounded-lg border border-zinc-800/80 bg-[#121216] p-3 text-xs sm:grid-cols-3">
                              <div>
                                <div className="text-[11px] text-zinc-500">Stored File Name</div>
                                <div className="mt-0.5 truncate font-mono text-zinc-200">
                                  {ed.fileName || 'None uploaded'}
                                </div>
                              </div>
                              <div>
                                <div className="text-[11px] text-zinc-500">Stored File Size</div>
                                <div className="mt-0.5 font-mono text-zinc-200 tabular-nums">
                                  {ed.fileSizeBytes
                                    ? formatFileSizeBytes(ed.fileSizeBytes)
                                    : ed.fileSizeLabel || 'TBA'}
                                </div>
                              </div>
                              <div>
                                <div className="text-[11px] text-zinc-500">Private R2 Object Key</div>
                                <div className="mt-0.5 truncate font-mono text-zinc-300">
                                  {ed.r2ObjectKey || 'Pending Cloudflare R2 upload'}
                                </div>
                              </div>
                            </div>

                            {/* Build Metadata Fields */}
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                              <div>
                                <label className="mb-1 block text-[11px] text-zinc-400">
                                  Price Units (0 = Free · ≈{' '}
                                  {formatUsdPrice(Number(draft.priceKsh || 0), paymentCapabilities?.paypalKesPerUsd, { freeLabel: '$0.00' })}
                                  )
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  value={draft.priceKsh}
                                  onChange={(e) =>
                                    setEditionDrafts((prev) => ({
                                      ...prev,
                                      [ed.id]: { ...draft, priceKsh: Number(e.target.value) },
                                    }))
                                  }
                                  className="w-full rounded-md border border-zinc-800 bg-[#121216] px-2.5 py-1.5 font-mono text-xs text-zinc-100"
                                />
                              </div>

                              <div>
                                <label className="mb-1 block text-[11px] text-zinc-400">
                                  Version Number
                                </label>
                                <input
                                  type="text"
                                  value={draft.version}
                                  onChange={(e) =>
                                    setEditionDrafts((prev) => ({
                                      ...prev,
                                      [ed.id]: { ...draft, version: e.target.value },
                                    }))
                                  }
                                  placeholder="e.g. 1.4.2"
                                  className="w-full rounded-md border border-zinc-800 bg-[#121216] px-2.5 py-1.5 font-mono text-xs text-zinc-100"
                                />
                              </div>

                              <div>
                                <label className="mb-1 block text-[11px] text-zinc-400">
                                  Release Date
                                </label>
                                <input
                                  type="text"
                                  value={draft.releaseDate}
                                  onChange={(e) =>
                                    setEditionDrafts((prev) => ({
                                      ...prev,
                                      [ed.id]: { ...draft, releaseDate: e.target.value },
                                    }))
                                  }
                                  placeholder="YYYY-MM-DD or TBA"
                                  className="w-full rounded-md border border-zinc-800 bg-[#121216] px-2.5 py-1.5 font-mono text-xs text-zinc-100"
                                />
                              </div>

                              <div>
                                <label className="mb-1 block text-[11px] text-zinc-400">
                                  Availability Status
                                </label>
                                <select
                                  value={draft.availability}
                                  onChange={(e) =>
                                    setEditionDrafts((prev) => ({
                                      ...prev,
                                      [ed.id]: {
                                        ...draft,
                                        availability: e.target.value as 'available' | 'coming-soon',
                                      },
                                    }))
                                  }
                                  className="w-full rounded-md border border-zinc-800 bg-[#121216] px-2.5 py-1.5 text-xs text-zinc-100"
                                >
                                  <option value="available">Available</option>
                                  <option value="coming-soon">Coming Soon</option>
                                </select>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                              <div className="sm:col-span-1">
                                <label className="mb-1 block text-[11px] text-zinc-400">
                                  Display File Size
                                </label>
                                <input
                                  type="text"
                                  value={draft.fileSizeLabel}
                                  onChange={(e) =>
                                    setEditionDrafts((prev) => ({
                                      ...prev,
                                      [ed.id]: { ...draft, fileSizeLabel: e.target.value },
                                    }))
                                  }
                                  placeholder="e.g. 2.4 GB or TBA"
                                  className="w-full rounded-md border border-zinc-800 bg-[#121216] px-2.5 py-1.5 font-mono text-xs text-zinc-100"
                                />
                              </div>

                              <div className="sm:col-span-3">
                                <label className="mb-1 block text-[11px] text-zinc-400">
                                  Release Notes
                                </label>
                                <input
                                  type="text"
                                  value={draft.releaseNotes}
                                  onChange={(e) =>
                                    setEditionDrafts((prev) => ({
                                      ...prev,
                                      [ed.id]: { ...draft, releaseNotes: e.target.value },
                                    }))
                                  }
                                  placeholder="Release notes for this build..."
                                  className="w-full rounded-md border border-zinc-800 bg-[#121216] px-2.5 py-1.5 text-xs text-zinc-100"
                                />
                              </div>
                            </div>

                            {/* Build File Selector, Upload Progress & Actions */}
                            <div className="space-y-3 border-t border-zinc-800/80 pt-3">
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex flex-wrap items-center gap-2.5">
                                  <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg border border-zinc-700 bg-[#121216] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:border-zinc-500 hover:bg-zinc-900">
                                    <FileArchive className="h-3.5 w-3.5" />
                                    <span>
                                      {ed.hasUploadedBuild ? 'Choose Replacement File' : 'Select Build File'}
                                    </span>
                                    <input
                                      type="file"
                                      accept={meta.acceptExtensions}
                                      className="sr-only"
                                      disabled={isUploading || deletingBuildId === ed.id}
                                      onChange={(ev) => handleSelectBuildFile(ed.id, ev)}
                                    />
                                  </label>

                                  <div className="text-xs text-zinc-400">
                                    {stagedFile ? (
                                      <span className="font-mono text-zinc-200">
                                        Selected: {stagedFile.name} (
                                        {formatFileSizeBytes(stagedFile.size)})
                                      </span>
                                    ) : (
                                      <span>Accepted: {meta.extLabel}</span>
                                    )}
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={isSaving || isUploading || deletingBuildId === ed.id}
                                    onClick={() => handleSaveBuildMetadata(ed.id)}
                                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                                  >
                                    <Save className="h-3.5 w-3.5" />
                                    {isSaving ? 'Saving...' : 'Save Build Details'}
                                  </button>

                                  <button
                                    type="button"
                                    disabled={!stagedFile || isUploading || deletingBuildId === ed.id}
                                    onClick={() => handleUploadBuildToR2(ed.id)}
                                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-white disabled:cursor-not-allowed disabled:opacity-45"
                                  >
                                    <Upload className="h-3.5 w-3.5" />
                                    {isUploading
                                      ? `Uploading ${progressPct}%`
                                      : ed.hasUploadedBuild
                                        ? 'Replace Build in R2'
                                        : 'Upload Build to R2'}
                                  </button>

                                  {ed.hasUploadedBuild && (
                                    confirmDeleteBuildId === ed.id ? (
                                      <div className="flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          disabled={deletingBuildId === ed.id || isUploading}
                                          onClick={() => handleDeleteBuild(ed.id)}
                                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-red-800 bg-red-950/70 px-3 py-2 text-xs font-semibold text-red-200 hover:bg-red-900/70 disabled:opacity-50"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                          {deletingBuildId === ed.id ? 'Deleting...' : 'Confirm Delete'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={deletingBuildId === ed.id}
                                          onClick={() => setConfirmDeleteBuildId(null)}
                                          className="inline-flex min-h-[38px] items-center rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-300 hover:bg-zinc-800"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={isUploading || deletingBuildId === ed.id}
                                        onClick={() => setConfirmDeleteBuildId(ed.id)}
                                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-red-900/60 bg-zinc-950 px-3 py-2 text-xs font-medium text-red-300 hover:border-red-700 hover:bg-red-950/40 disabled:opacity-50"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                        Delete Build
                                      </button>
                                    )
                                  )}
                                </div>
                              </div>

                              {/* Real XHR Upload Progress Bar */}
                              {isUploading && (
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between text-[11px] text-zinc-300">
                                    <span>Uploading binary to private Cloudflare R2 storage...</span>
                                    <span className="font-mono tabular-nums">{progressPct}%</span>
                                  </div>
                                  <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-900">
                                    <div
                                      className="h-full bg-zinc-200 transition-all duration-150"
                                      style={{ width: `${progressPct}%` }}
                                    />
                                  </div>
                                </div>
                              )}

                              {/* Build-specific Error Display (e.g. R2 Missing Credentials 503) */}
                              {buildError && (
                                <div className="rounded-lg border border-red-900/70 bg-red-950/40 px-3.5 py-2.5 text-xs text-red-200">
                                  {buildError}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      }
                    )}
                  </div>
                </section>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Orders & Customers */}
      {tab === 'orders' && overview && (
        <div className="space-y-8">
          {paymentCapabilities && (
            <div className="rounded-xl border border-zinc-800 bg-[#121216] p-5">
              <div className="flex flex-col gap-2 border-b border-zinc-800 pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="font-display text-base font-semibold text-zinc-100">
                    Payment Processors &amp; Checkout Readiness
                  </h2>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    Paystack: <span className="font-mono text-zinc-200">{paymentCapabilities.paystackMode}</span> · PayPal:{' '}
                    <span className="font-mono text-zinc-200">{paymentCapabilities.paypalMode}</span>
                  </p>
                </div>
                {paymentCapabilities.missingEnvVars.length > 0 && (
                  <div className="font-mono text-[11px] text-amber-300">
                    Missing / Inactive: {paymentCapabilities.missingEnvVars.join(', ')}
                  </div>
                )}
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {paymentCapabilities.methods.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-lg border border-zinc-800 bg-zinc-950 p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-100">{m.label}</span>
                      <span
                        className={`font-mono text-[11px] ${
                          m.enabled ? 'text-emerald-400' : 'text-amber-300'
                        }`}
                      >
                        {m.enabled ? `ENABLED (${m.mode.toUpperCase()})` : 'NOT ACTIVE'}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-zinc-400">
                      {m.chargeCurrency} · {m.feeSummary}
                    </div>
                    <p className="mt-1.5 leading-relaxed text-[11px] text-zinc-400">{m.reason}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-zinc-800 bg-[#121216]">
            <div className="flex items-center gap-2 border-b border-zinc-800 px-5 py-4">
              <ShoppingBag className="h-4 w-4 text-zinc-400" />
              <h2 className="font-display text-base font-semibold text-zinc-100">
                Orders &amp; Payments ({overview.orders.length})
              </h2>
            </div>
            {overview.orders.length === 0 ? (
              <div className="p-6 text-sm text-zinc-400">No orders placed yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-zinc-800 bg-zinc-950 text-zinc-400">
                    <tr>
                      <th className="px-4 py-3">Reference</th>
                      <th className="px-4 py-3">Customer</th>
                      <th className="px-4 py-3">Game &amp; Edition</th>
                      <th className="px-4 py-3">Method</th>
                      <th className="px-4 py-3">Amount</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800">
                    {overview.orders.map((o) => (
                      <tr key={o.id}>
                        <td className="px-4 py-3 font-mono text-zinc-200">{o.reference}</td>
                        <td className="px-4 py-3 text-zinc-300">
                          {o.customerName} ({o.customerEmail})
                        </td>
                        <td className="px-4 py-3 text-zinc-300">
                          {o.gameTitle} · {o.editionLabel}
                        </td>
                        <td className="px-4 py-3 text-zinc-400">
                          {formatOrderMethodLabel(o)}
                        </td>
                        <td className="px-4 py-3 font-mono text-zinc-200 tabular-nums">
                          {o.settlementCurrency === 'USD' && o.settlementAmount
                            ? `$${o.settlementAmount} USD`
                            : formatUsdPrice(o.amountKsh, paymentCapabilities?.paypalKesPerUsd, {
                                freeLabel: '$0.00 USD',
                                includeCurrencyCode: true,
                              })}
                        </td>
                        <td className="px-4 py-3 font-medium text-zinc-200">
                          {o.status.toUpperCase()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-zinc-800 bg-[#121216]">
            <div className="flex items-center gap-2 border-b border-zinc-800 px-5 py-4">
              <Users className="h-4 w-4 text-zinc-400" />
              <h2 className="font-display text-base font-semibold text-zinc-100">
                Registered Customers ({overview.customers.length})
              </h2>
            </div>
            {overview.customers.length === 0 ? (
              <div className="p-6 text-sm text-zinc-400">No customers registered yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-zinc-800 bg-zinc-950 text-zinc-400">
                    <tr>
                      <th className="px-4 py-3">Name</th>
                      <th className="px-4 py-3">Email</th>
                      <th className="px-4 py-3">Joined</th>
                      <th className="px-4 py-3">Owned Editions</th>
                      <th className="px-4 py-3">Verified Spend</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800">
                    {overview.customers.map((c) => (
                      <tr key={c.id}>
                        <td className="px-4 py-3 font-medium text-zinc-100">{c.fullName}</td>
                        <td className="px-4 py-3 text-zinc-300">{c.email}</td>
                        <td className="px-4 py-3 font-mono text-zinc-400 tabular-nums">
                          {c.createdAt.slice(0, 10)}
                        </td>
                        <td className="px-4 py-3 font-mono text-zinc-200 tabular-nums">
                          {c.ownedCount}
                        </td>
                        <td className="px-4 py-3 font-mono text-zinc-200 tabular-nums">
                          {formatUsdPrice(c.totalSpentKsh, paymentCapabilities?.paypalKesPerUsd, {
                            freeLabel: '$0.00 USD',
                            includeCurrencyCode: true,
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Announcements */}
      {tab === 'announcements' && overview && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form
            onSubmit={handlePublishAnnouncement}
            className="space-y-4 rounded-xl border border-zinc-800 bg-[#121216] p-6 lg:col-span-5"
          >
            <h2 className="font-display text-lg font-semibold text-zinc-100">
              Publish Announcement
            </h2>
            <input
              type="text"
              required
              value={annTitle}
              onChange={(e) => setAnnTitle(e.target.value)}
              placeholder="Announcement Headline"
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100"
            />
            <select
              value={annCat}
              onChange={(e) => setAnnCat(e.target.value as Announcement['category'])}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100"
            >
              <option value="Release">Release</option>
              <option value="Platform">Platform</option>
              <option value="Update">Update</option>
              <option value="Security">Security</option>
            </select>
            <textarea
              rows={4}
              required
              value={annBody}
              onChange={(e) => setAnnBody(e.target.value)}
              placeholder="Announcement body..."
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100"
            />
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={annPinned}
                onChange={(e) => setAnnPinned(e.target.checked)}
                className="rounded border-zinc-700"
              />
              Pin announcement at top of storefront
            </label>
            <button
              type="submit"
              className="min-h-[42px] w-full rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-white"
            >
              Publish to Storefront
            </button>
          </form>

          <div className="space-y-3 lg:col-span-7">
            {overview.announcements.map((a) => (
              <div
                key={a.id}
                className="flex items-start justify-between gap-4 rounded-xl border border-zinc-800 bg-[#121216] p-5"
              >
                <div>
                  <div className="text-xs text-zinc-400">
                    {a.category} · <span className="font-mono">{a.publishedAt}</span>
                    {a.pinned ? ' · Pinned' : ''}
                  </div>
                  <h3 className="mt-1 font-display text-base font-semibold text-zinc-100">
                    {a.title}
                  </h3>
                  <p className="mt-1.5 text-xs text-zinc-400">{a.body}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteAnnouncement(a.id)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-500 hover:bg-red-950/50 hover:text-red-300"
                  aria-label={`Delete announcement ${a.title}`}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 4: Support Tickets */}
      {tab === 'tickets' && overview && (
        <div className="space-y-3">
          {overview.supportTickets.length === 0 ? (
            <div className="rounded-xl border border-zinc-800 bg-[#121216] p-8 text-center text-sm text-zinc-400">
              No customer support tickets submitted yet.
            </div>
          ) : (
            overview.supportTickets.map((t) => (
              <div
                key={t.id}
                className="flex flex-col justify-between gap-4 rounded-xl border border-zinc-800 bg-[#121216] p-5 sm:flex-row sm:items-center"
              >
                <div>
                  <div className="text-xs text-zinc-400">
                    {t.name} ({t.email}) · {t.gameTitle} ·{' '}
                    <span className="font-mono">{t.createdAt.slice(0, 10)}</span>
                  </div>
                  <h3 className="mt-1 font-display text-base font-semibold text-zinc-100">
                    {t.subject}
                  </h3>
                  <p className="mt-1 text-xs text-zinc-300">{t.message}</p>
                </div>

                <select
                  value={t.status}
                  onChange={(e) =>
                    handleTicketStatus(t.id, e.target.value as 'open' | 'in-review' | 'resolved')
                  }
                  className="min-h-[38px] rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100"
                >
                  <option value="open">Open</option>
                  <option value="in-review">In Review</option>
                  <option value="resolved">Resolved</option>
                </select>
              </div>
            ))
          )}
        </div>
      )}

      {selectedGame && creativeEditorState?.open && (
        <ItemImageCreativeModal
          open={creativeEditorState.open}
          game={selectedGame}
          initialImageSrc={creativeEditorState.initialImageSrc}
          initialRole={creativeEditorState.initialRole}
          sourceGalleryUrl={creativeEditorState.sourceGalleryUrl}
          usdRate={paymentCapabilities?.paypalKesPerUsd || 129}
          onClose={() => setCreativeEditorState(null)}
          onSaveImageFile={handleSaveCreativeImage}
        />
      )}
    </div>
  );
}
