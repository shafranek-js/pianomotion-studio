import * as Dialog from "@radix-ui/react-dialog";
import { createPortal } from "react-dom";
import clientPackage from "../../package.json";
import { applicationBuildId } from "../pwa/urls";
import { formatStudioReleaseVersion } from "./releaseVersion";
import { CustomCameraMenu } from "./CustomCameraMenu";
import "./studio.css";
import {
  Activity,
  GraduationCap,
  BookOpen,
  Bookmark,
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleDot,
  CircleHelp,
  Download,
  FileUp,
  FolderOpen,
  Keyboard,
  LoaderCircle,
  Maximize2,
  PanelLeft,
  PanelRight,
  Pin,
  PinOff,
  Piano,
  Save,
  Settings2,
  UserRound,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  DEFAULT_STUDIO_LAYOUT_PREFERENCES,
  loadStudioLayoutPreferences,
  patchStudioLayoutPreferences,
  sanitizeStudioLayoutPreferences,
} from "./layoutPreferences.ts";
import type {
  InspectorTab,
  StudioLayoutPreferences,
  StudioShellProps,
  StudioView,
} from "./types.ts";
import { CAMERA_PRESETS, normalizeStudioView } from "./types.ts";
import { useI18n, type TranslationDictionary } from "../i18n";

const inspectorTabs: Array<{ id: InspectorTab; label: string }> = [
  { id: "scene", label: "Scene" },
  { id: "pianist", label: "Pianist" },
  { id: "audio", label: "Audio" },
  { id: "diagnostics", label: "Diagnostics" },
];

function getEditorShortcuts(dict: TranslationDictionary) {
  return [
    { key: "Ctrl / Cmd + A", description: dict.shell.shortcutSelectAll },
    { key: "Escape", description: dict.shell.shortcutClearSelection },
    { key: "← / →", description: dict.shell.shortcutPrevNextNote },
    { key: "1 – 5", description: dict.shell.shortcutAssignFinger },
    { key: "0", description: dict.shell.shortcutClearFingering },
    { key: "Delete / Backspace", description: dict.shell.shortcutMarkUnplayable },
    { key: "L / R", description: dict.shell.shortcutAssignHand },
    { key: "G", description: dict.shell.shortcutToggleGlissando },
    { key: "Ctrl / Cmd + Z", description: dict.shell.shortcutUndo },
    { key: "Ctrl / Cmd + Y", description: dict.shell.shortcutRedo },
    { key: "Ctrl / Cmd + Shift + Z", description: dict.shell.shortcutRedo },
  ];
}

const studioBuildId = applicationBuildId();
const studioReleaseVersion = formatStudioReleaseVersion(clientPackage.version, studioBuildId);

type PanelKind = "projects" | "inspector" | "practice";
type ResizeSide = "left" | "right";

export function StudioShell(props: StudioShellProps) {
  const {
    projectName,
    hasProject,
    viewMode,
    onViewModeChange,
    is3DView = false,
    onToggle3DView,
    camera3DPreset = "concert",
    onCamera3DPresetChange,
    customCameraViews = [],
    activeCustomCameraId = null,
    onSelectCustomCameraView,
    onSaveCustomCameraView,
    onUpdateCustomCameraView,
    onRenameCustomCameraView,
    onDeleteCustomCameraView,
    autoFitActiveKeys = false,
    onToggleAutoFitActiveKeys,
    onResetLearnCamera,
    status,
    busy = false,
    focusModeDisabled = false,
    focusModeDisabledReason,
    scoreDraftPending = false,
    onOpenMidi,
    onOpenBuiltinMelodies,
    onCreateBlankScore,
    onOpenPackage,
    onSave,
    onExportMidi,
    onExportPackage,
    onExportVideo,
    videoExportUnavailableReason,
    canSave,
    canExport,
    onOpenPreferences,
    onOpenPianist,
    projectsPanel,
    inspector,
    practicePanel,
    workspace,
    transport,
    footerAddon,
    dialogs,
    headerAddon,
  } = props;
  const { dict } = useI18n();
  const [preferences, setPreferences] = useState<StudioLayoutPreferences>({
    ...DEFAULT_STUDIO_LAYOUT_PREFERENCES,
  });
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);
  const hasInteractedRef = useRef(false);
  useEffect(() => {
    hasInteractedRef.current = hasInteracted;
  }, [hasInteracted]);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === "undefined" ? 1280 : window.innerWidth,
  );
  const [focusPanelViewportWidth, setFocusPanelViewportWidth] = useState<number | null>(null);
  const [menu, setMenu] = useState<"file" | "export" | "help" | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [preferenceSaveError, setPreferenceSaveError] = useState(false);
  const resizeRef = useRef<{ side: ResizeSide; startX: number; startWidth: number } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuPopoverRef = useRef<HTMLDivElement | null>(null);
  const [menuPosition, setMenuPosition] = useState({ left: 8, top: 8, maxHeight: 200, ready: false });
  const fileMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const exportMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const helpMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const panelReturnFocusRef = useRef<HTMLElement | null>(null);
  const focusTriggerRef = useRef<HTMLButtonElement | null>(null);
  const focusWorkspaceRef = useRef<HTMLElement | null>(null);
  const previousFocusModeRef = useRef(false);
  const fullscreenGenerationRef = useRef(0);
  const focusLayoutGenerationRef = useRef(0);
  const ownedFullscreenRef = useRef<{ element: HTMLElement; generation: number; entered: boolean } | null>(null);
  const responsiveSheetTransitionRef = useRef(false);
  const mobileStateRef = useRef(viewportWidth < 900);
  const panelTriggersRef = useRef<Record<PanelKind, HTMLButtonElement | null>>({ projects: null, inspector: null, practice: null });

  const menuTriggerRef = useCallback((target: NonNullable<typeof menu>) => {
    if (target === "file") return fileMenuTriggerRef;
    if (target === "export") return exportMenuTriggerRef;
    return helpMenuTriggerRef;
  }, []);

  // Fullscreen may cross responsive breakpoints. Keep hidden panel drafts in
  // their original React slot until fullscreen has returned to its final size.
  const panelViewportWidth = focusPanelViewportWidth ?? viewportWidth;
  const isMobileSheet = panelViewportWidth < 900;
  const focusMode = preferences.focusMode && !focusModeDisabled;
  const effectiveView: StudioView = normalizeStudioView(viewMode);
  // Keep a saved Practice selection across the welcome/bootstrap states, but do
  // not render an empty panel until the player supplies its content.
  const effectiveActivePanel: PanelKind | null = preferences.activePanel === "practice" && (!hasProject || !practicePanel)
    ? null
    : preferences.activePanel;
  const activePanelSide: ResizeSide = effectiveActivePanel === "projects" ? "left" : "right";
  const panelWidth = activePanelSide === "left" ? preferences.leftWidth : preferences.rightWidth;
  const availableCenterWidth = panelViewportWidth - panelWidth - (panelViewportWidth >= 900 ? 88 : 24);
  const canDock = Boolean(
    effectiveActivePanel && preferences.pinnedSide && panelViewportWidth >= 1440 &&
    availableCenterWidth >= 960,
  );
  const shownDock = canDock ? effectiveActivePanel : null;
  // Keep desktop panel contents mounted during Focus so editor drafts survive.
  const overlayPanel = !isMobileSheet && !canDock ? effectiveActivePanel : null;
  const mobilePanel = isMobileSheet && !focusMode ? effectiveActivePanel : null;
  const overlaySide = activePanelSide;
  const activeWidth = overlaySide === "left" ? preferences.leftWidth : preferences.rightWidth;
  const desktopPanel = focusMode ? null : overlayPanel ?? shownDock;

  const updatePreferences = useCallback((update: (current: StudioLayoutPreferences) => StudioLayoutPreferences) => {
    setHasInteracted(true);
    setPreferences((current) => sanitizeStudioLayoutPreferences(update(current)));
  }, []);

  const exitFocusMode = useCallback(() => {
    const owned = ownedFullscreenRef.current;
    ownedFullscreenRef.current = null;
    fullscreenGenerationRef.current += 1;
    const layoutGeneration = ++focusLayoutGenerationRef.current;
    const releasePanelLayout = () => {
      // Let the fullscreen resize event and React width update settle first.
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
        if (focusLayoutGenerationRef.current === layoutGeneration) setFocusPanelViewportWidth(null);
      }));
    };
    if (owned && document.fullscreenElement === owned.element) {
      void document.exitFullscreen().then(releasePanelLayout, releasePanelLayout);
    } else releasePanelLayout();
    updatePreferences((current) => ({ ...current, focusMode: false }));
  }, [updatePreferences]);

  useEffect(() => {
    const onFullscreenChange = () => {
      const owned = ownedFullscreenRef.current;
      if (!owned) {
        // Native Escape may leave a preexisting fullscreen session without
        // delivering a key event. Restore Focus chrome without claiming ownership.
        if (!document.fullscreenElement && previousFocusModeRef.current) exitFocusMode();
        return;
      }
      if (document.fullscreenElement === owned.element) owned.entered = true;
      else if (owned.entered) exitFocusMode();
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      const owned = ownedFullscreenRef.current;
      ownedFullscreenRef.current = null;
      fullscreenGenerationRef.current += 1;
      focusLayoutGenerationRef.current += 1;
      if (owned && document.fullscreenElement === owned.element) {
        void document.exitFullscreen().catch(() => undefined);
      }
    };
  }, [exitFocusMode]);

  useEffect(() => {
    if (!focusModeDisabled || !preferences.focusMode) return;
    // Normalize a saved Focus layout when an editor or pose draft needs its tools.
    const frame = window.requestAnimationFrame(exitFocusMode);
    return () => window.cancelAnimationFrame(frame);
  }, [focusModeDisabled, preferences.focusMode, exitFocusMode]);

  useLayoutEffect(() => {
    const wasFocused = previousFocusModeRef.current;
    previousFocusModeRef.current = focusMode;
    if (!focusMode && !wasFocused) return;
    // A real dialog keeps its own focus and Escape handling, including unsaved drafts.
    if (Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"], dialog[open]'))
      .some((dialog) => dialog.getClientRects().length > 0)) return;
    if (focusMode) focusWorkspaceRef.current?.focus({ preventScroll: true });
    else focusTriggerRef.current?.focus({ preventScroll: true });
  }, [focusMode]);

  useEffect(() => {
    if (!focusMode) return;
    const onFocusEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"], dialog[open]'))
        .some((dialog) => dialog.getClientRects().length > 0)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      exitFocusMode();
    };
    // Capture before editor selection, release disclosures, and panel shortcuts.
    window.addEventListener("keydown", onFocusEscape, true);
    return () => window.removeEventListener("keydown", onFocusEscape, true);
  }, [focusMode, exitFocusMode]);

  useEffect(() => {
    let live = true;
    void loadStudioLayoutPreferences().then((loaded) => {
      if (!live) return;
      if (!hasInteractedRef.current) {
        if (loaded.focusMode) {
          setMenu(null);
          focusLayoutGenerationRef.current += 1;
          setFocusPanelViewportWidth(window.innerWidth);
        }
        setPreferences(loaded);
      }
    }).catch(() => {
      if (!live) return;
      if (!hasInteractedRef.current) {
        setPreferences(DEFAULT_STUDIO_LAYOUT_PREFERENCES);
      }
    }).finally(() => {
      if (live) setPreferencesReady(true);
    });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (!preferencesReady) return;
    const shellPatch = {
      activePanel: preferences.activePanel,
      pinnedSide: preferences.pinnedSide,
      leftWidth: preferences.leftWidth,
      rightWidth: preferences.rightWidth,
      splitRatio: preferences.splitRatio,
      inspectorTab: preferences.inspectorTab,
      focusMode: preferences.focusMode,
    };
    const timer = window.setTimeout(() => {
      void patchStudioLayoutPreferences(shellPatch).then(() => {
        setPreferenceSaveError(false);
      }).catch(() => {
        setPreferenceSaveError(true);
      });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [
    preferences.activePanel,
    preferences.pinnedSide,
    preferences.leftWidth,
    preferences.rightWidth,
    preferences.splitRatio,
    preferences.inspectorTab,
    preferences.focusMode,
    preferencesReady,
  ]);

  useEffect(() => {
    const updateWidth = () => {
      const nextMobile = window.innerWidth < 900;
      if (nextMobile !== mobileStateRef.current) {
        responsiveSheetTransitionRef.current = Boolean(document.querySelector(
          '.studio-shell [data-testid="projects-panel"], .studio-shell [data-testid="inspector-panel"], .studio-shell [data-testid="practice-panel"]',
        ));
        mobileStateRef.current = nextMobile;
      }
      setViewportWidth(window.innerWidth);
    };
    window.addEventListener("resize", updateWidth, { passive: true });
    return () => window.removeEventListener("resize", updateWidth);
  }, []);

  useEffect(() => {
    if (shortcutsOpen || menu || isMobileSheet || !desktopPanel) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest(
        '[role="dialog"], [aria-modal="true"], [role="menu"]',
      )) return;
      event.preventDefault();
      updatePreferences((current) => ({ ...current, activePanel: null }));
      window.requestAnimationFrame(() => {
        const returnTarget = panelReturnFocusRef.current ?? panelTriggersRef.current[desktopPanel];
        if (returnTarget?.isConnected) returnTarget.focus();
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [shortcutsOpen, menu, isMobileSheet, desktopPanel, updatePreferences]);

  useEffect(() => {
    const onPointerMove = (event: globalThis.PointerEvent) => {
      const drag = resizeRef.current;
      if (!drag) return;
      const direction = drag.side === "left" ? 1 : -1;
      const nextWidth = drag.startWidth + (event.clientX - drag.startX) * direction;
      updatePreferences((current) => drag.side === "left"
        ? { ...current, leftWidth: nextWidth }
        : { ...current, rightWidth: nextWidth });
    };
    const onPointerUp = () => { resizeRef.current = null; };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [updatePreferences]);

  useEffect(() => {
    if (!menu) return;
    const focusFrame = window.requestAnimationFrame(() => {
      menuPopoverRef.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus({ preventScroll: true });
    });
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenu(null);
        menuTriggerRef(menu).current?.focus({ preventScroll: true });
      }
    };
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !menuPopoverRef.current?.contains(target)) setMenu(null);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [menu, menuTriggerRef]);

  useLayoutEffect(() => {
    if (!menu) return;

    const trigger = menuTriggerRef(menu).current;
    const popover = menuPopoverRef.current;
    if (!trigger || !popover) return;
    const header = trigger.closest<HTMLElement>(".studio-header");
    if (header) header.scrollTop = 0;

    const updatePosition = () => {
      const anchor = trigger.getBoundingClientRect();
      const width = popover.getBoundingClientRect().width;
      const naturalHeight = popover.scrollHeight;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const margin = 8;
      const gap = 7;
      const isSideRail = Boolean(trigger.closest(".studio-tool-rail")) && viewportWidth >= 900;
      const availableBelow = Math.max(0, viewportHeight - margin - (anchor.bottom + gap));
      const availableAbove = Math.max(0, anchor.top - gap - margin);
      const placeBelow = naturalHeight <= availableBelow || availableBelow >= availableAbove;
      const maxHeight = isSideRail ? Math.max(0, viewportHeight - margin * 2) : placeBelow ? availableBelow : availableAbove;
      const height = Math.min(naturalHeight, maxHeight);
      const rawTop = isSideRail ? anchor.top : placeBelow ? anchor.bottom + gap : anchor.top - gap - height;
      const top = Math.min(Math.max(margin, rawTop), Math.max(margin, viewportHeight - margin - height));
      const rawLeft = isSideRail ? anchor.right + gap : popover.classList.contains("studio-menu-right") ? anchor.right - width : anchor.left;
      const left = Math.min(Math.max(margin, rawLeft), Math.max(margin, viewportWidth - margin - width));

      setMenuPosition((current) => current.left === left && current.top === top && current.maxHeight === maxHeight && current.ready
        ? current
        : { left, top, maxHeight, ready: true });
    };

    updatePosition();
    window.addEventListener("resize", updatePosition, { passive: true });
    window.addEventListener("scroll", updatePosition, { passive: true, capture: true });
    const visualViewport = window.visualViewport;
    visualViewport?.addEventListener("resize", updatePosition, { passive: true });
    visualViewport?.addEventListener("scroll", updatePosition, { passive: true });
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updatePosition);
    resizeObserver?.observe(trigger);
    resizeObserver?.observe(popover);

    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      visualViewport?.removeEventListener("resize", updatePosition);
      visualViewport?.removeEventListener("scroll", updatePosition);
      resizeObserver?.disconnect();
    };
  }, [menu, menuTriggerRef]);

  const openPanel = (panel: PanelKind, opener?: HTMLElement) => {
    if (opener) panelReturnFocusRef.current = opener;
    updatePreferences((current) => ({
      ...current,
      activePanel: current.activePanel === panel ? null : panel,
      pinnedSide: current.activePanel !== panel && current.pinnedSide
        ? panel === "projects" ? "left" : "right"
        : current.pinnedSide,
    }));
  };
  const closePanel = () => {
    updatePreferences((current) => ({ ...current, activePanel: null }));
    window.requestAnimationFrame(() => {
      if (panelReturnFocusRef.current?.isConnected) panelReturnFocusRef.current.focus();
    });
  };
  const enterFocusMode = () => {
    setMenu(null);
    focusLayoutGenerationRef.current += 1;
    setFocusPanelViewportWidth((current) => current ?? viewportWidth);
    updatePreferences((current) => ({ ...current, focusMode: true }));
    // Include body-level dialog portals in fullscreen so modal drafts remain usable.
    const element = document.documentElement;
    // Invoke from the click gesture only. Saved Focus stays inside the browser tab.
    // An existing fullscreen session belongs to its original owner.
    if (!element?.requestFullscreen || document.fullscreenElement) return;
    const generation = ++fullscreenGenerationRef.current;
    const owned = { element, generation, entered: false };
    ownedFullscreenRef.current = owned;
    try {
      void element.requestFullscreen().then(() => {
        if (fullscreenGenerationRef.current !== generation || ownedFullscreenRef.current !== owned) {
          // Escape or unmount may happen before the browser resolves its request.
          if (document.fullscreenElement === element && ownedFullscreenRef.current?.element !== element) {
            void document.exitFullscreen().catch(() => undefined);
          }
          return;
        }
        owned.entered = document.fullscreenElement === element;
        if (!owned.entered) ownedFullscreenRef.current = null;
      }).catch(() => {
        if (ownedFullscreenRef.current === owned) ownedFullscreenRef.current = null;
      });
    } catch {
      if (ownedFullscreenRef.current === owned) ownedFullscreenRef.current = null;
    }
  };
  const openDiagnostics = (event: ReactMouseEvent<HTMLButtonElement>) => {
    panelReturnFocusRef.current = event.currentTarget;
    updatePreferences((current) => ({
      ...current,
      activePanel: "inspector",
      pinnedSide: current.pinnedSide ? "right" : null,
      inspectorTab: "diagnostics",
      focusMode: false,
    }));
  };
  const changeInspectorTab = (tab: InspectorTab) => updatePreferences((current) => ({ ...current, inspectorTab: tab }));
  const setPanelPinned = (panel: PanelKind, _side: ResizeSide) => {
    const assignedSide: ResizeSide = panel === "projects" ? "left" : "right";
    if (_side !== assignedSide) return;
    updatePreferences((current) => ({
      ...current,
      activePanel: panel,
      pinnedSide: current.pinnedSide === assignedSide ? null : assignedSide,
    }));
  };

  const startResize = (side: ResizeSide, event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    resizeRef.current = {
      side,
      startX: event.clientX,
      startWidth: side === "left" ? preferences.leftWidth : preferences.rightWidth,
    };
  };

  const resizeWithKeyboard = useCallback((side: ResizeSide, event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const increment = event.shiftKey ? 24 : 8;
    const direction = (event.key === "ArrowRight" ? 1 : -1) * (side === "left" ? 1 : -1);
    updatePreferences((current) => side === "left"
      ? { ...current, leftWidth: current.leftWidth + direction * increment }
      : { ...current, rightWidth: current.rightWidth + direction * increment });
  }, [updatePreferences]);

  const resizeHandle = (side: ResizeSide) => (
    <div
      className="studio-resize-handle"
      role="separator"
      aria-label={`Resize ${side} panel`}
      aria-orientation="vertical"
      aria-valuemin={side === "left" ? 280 : 300}
      aria-valuemax={side === "left" ? 400 : 440}
      aria-valuenow={side === "left" ? preferences.leftWidth : preferences.rightWidth}
      tabIndex={0}
      onPointerDown={(event) => startResize(side, event)}
      onKeyDown={(event) => resizeWithKeyboard(side, event)}
    />
  );

  const inspectorContent = useMemo(() => typeof inspector === "function"
    ? inspector(preferences.inspectorTab)
    : inspector, [inspector, preferences.inspectorTab]);

  const getPanelTitle = (panel: PanelKind) => panel === "projects"
    ? dict.header.projects
    : panel === "inspector" ? dict.header.inspector : dict.practice.title;

  const getPanelContent = (panel: PanelKind): ReactNode => {
    if (panel === "projects") return projectsPanel;
    if (panel === "practice") return practicePanel;
    return (
    <div className="studio-inspector-content">
      <div className="studio-inspector-tabs" role="tablist" aria-label="Inspector sections">
        {inspectorTabs.map((tab) => (
          <button
            type="button"
            role="tab"
            id={`studio-inspector-tab-${tab.id}`}
            aria-controls="studio-inspector-tabpanel"
            aria-selected={preferences.inspectorTab === tab.id}
            tabIndex={preferences.inspectorTab === tab.id ? 0 : -1}
            data-tab={tab.id}
            className={preferences.inspectorTab === tab.id ? "is-active" : ""}
            key={tab.id}
            onClick={() => changeInspectorTab(tab.id)}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              const buttons = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[role=tab]") ?? []);
              const currentIndex = buttons.indexOf(event.currentTarget);
              const nextIndex = (currentIndex + (event.key === "ArrowRight" ? 1 : buttons.length - 1)) % buttons.length;
              const nextTab = buttons[nextIndex];
              const tabId = nextTab?.dataset.tab as InspectorTab | undefined;
              if (nextTab && tabId) {
                changeInspectorTab(tabId);
                nextTab.focus();
              }
            }}
          >{tab.label}</button>
        ))}
      </div>
      <div id="studio-inspector-tabpanel" role="tabpanel" aria-labelledby={`studio-inspector-tab-${preferences.inspectorTab}`}>
        {inspectorContent}
      </div>
    </div>
    );
  };

  const workspaceLayout = { effectiveView, focusMode };
  // StudioShell intentionally calls this public render prop to supply current shell state.
  const workspaceContent = typeof workspace === "function" ? workspace(workspaceLayout) : workspace;

  const canSaveProject = Boolean(onSave && hasProject && !busy && canSave !== false);
  const canExportProject = Boolean(hasProject && !busy && canExport !== false);
  const toggleMenu = (next: NonNullable<typeof menu>) => setMenu((current) => current === next ? null : next);
  const chooseFromMenu = (action: () => void, restoreFocus = true) => {
    const closingMenu = menu;
    setMenu(null);
    action();
    if (restoreFocus && closingMenu) {
      window.requestAnimationFrame(() => menuTriggerRef(closingMenu).current?.focus({ preventScroll: true }));
    }
  };
  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(event.key)) return;
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)"));
    if (items.length === 0) return;
    event.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    const nextIndex = event.key === "Home" ? 0
      : event.key === "End" ? items.length - 1
        : event.key === "ArrowDown" ? (currentIndex + 1 + items.length) % items.length
          : (currentIndex < 0 ? items.length - 1 : currentIndex - 1 + items.length) % items.length;
    items[nextIndex]?.focus();
  };
  const activeMenuRef = (node: HTMLDivElement | null) => { menuRef.current = node; };
  const renderMenuPopover = (className: string, label: string, children: ReactNode) => createPortal(
    <div
      ref={menuPopoverRef}
      className={`studio-menu-popover ${className}`.trim()}
      role="menu"
      aria-label={label}
      onKeyDown={handleMenuKeyDown}
      style={{
        left: `${menuPosition.left}px`,
        top: `${menuPosition.top}px`,
        maxHeight: `${menuPosition.maxHeight}px`,
        visibility: menuPosition.ready ? "visible" : "hidden",
      }}
    >{children}</div>,
    document.body,
  );

  const pinnedSide = preferences.pinnedSide;
  const pinnedPanelWidth = pinnedSide === "left" ? preferences.leftWidth : preferences.rightWidth;
  const mainStyle = !focusMode && shownDock && pinnedSide
    ? pinnedSide === "left"
      ? { gridTemplateColumns: `${pinnedPanelWidth}px minmax(0, 1fr)` }
      : { gridTemplateColumns: `minmax(0, 1fr) ${pinnedPanelWidth}px` }
    : undefined;
  const progressPercent = typeof status.progress === "number" && Number.isFinite(status.progress)
    ? Math.round(Math.min(1, Math.max(0, status.progress)) * 100)
    : 0;
  return (
    <div className="studio-shell" data-focus-mode={focusMode ? "on" : "off"} data-layout-ready={preferencesReady ? "true" : "false"} data-testid="studio-shell">
      <header className="studio-header" data-testid="studio-header" hidden={focusMode} inert={focusMode}>
        <div className="studio-brand" aria-label="PianoMotion Studio">
          <span className="studio-brand-mark" aria-hidden="true"><Piano size={18} strokeWidth={1.8} /></span>
          <span className="studio-brand-name">PianoMotion</span>
        </div>

        <div className="studio-menu-group studio-file-menu" ref={activeMenuRef}>
          <button
            type="button"
            className={`studio-header-button studio-menu-trigger ${menu === "file" ? "is-open" : ""}`}
            data-studio-file-trigger="true"
            aria-label={dict.header.file}
            aria-haspopup="menu"
            aria-expanded={menu === "file"}
            ref={fileMenuTriggerRef}
            onClick={() => toggleMenu("file")}
          ><span className="studio-file-label">{dict.header.file}</span><ChevronDown size={14} />
          </button>
          {!focusMode && menu === "file" && (
            renderMenuPopover("", dict.header.file, <>
              <span className="studio-menu-label">{dict.shell.projectMenuLabel}</span>
              <MenuItem icon={<FileUp />} onClick={() => chooseFromMenu(onOpenMidi)}>{dict.header.openMidi}</MenuItem>
              {onCreateBlankScore && <MenuItem icon={<FileUp />} onClick={() => chooseFromMenu(onCreateBlankScore)}>{dict.scoreEditor.newBlankScore}</MenuItem>}
              {onOpenBuiltinMelodies && <MenuItem icon={<FolderOpen />} onClick={() => chooseFromMenu(onOpenBuiltinMelodies)}>{dict.header.builtinMelodies.endsWith("...") ? dict.header.builtinMelodies.slice(0, -3) + "…" : dict.header.builtinMelodies}</MenuItem>}
              <MenuItem icon={<FolderOpen />} onClick={() => chooseFromMenu(onOpenPackage)}>{dict.header.openPackage.endsWith("...") ? dict.header.openPackage.slice(0, -3) + "…" : dict.header.openPackage}</MenuItem>
              <MenuItem icon={<FolderOpen />} onClick={() => chooseFromMenu(() => openPanel("projects", fileMenuTriggerRef.current ?? undefined))}>{dict.shell.openSavedProject}</MenuItem>
              <span className="studio-menu-divider" />
              <MenuItem icon={<Save />} disabled={!canSaveProject} onClick={() => onSave && chooseFromMenu(onSave)}>{dict.header.saveProject}</MenuItem>
            </>)
          )}
        </div>

        <div className="studio-project-name" title={projectName || dict.shell.untitledProject}>
          <span className="studio-project-dot" data-has-project={hasProject ? "true" : "false"} aria-hidden="true" />
          <span>{projectName ? (projectName.length > 36 ? projectName.slice(0, 33) + "…" : projectName) : dict.shell.untitledProject}</span>
        </div>

        <div className="studio-view-switch" role="group" aria-label="Workspace view">
          <button
            type="button"
            aria-pressed={effectiveView === "performance"}
            className={effectiveView === "performance" ? "is-active" : ""}
            onClick={() => {
              if (effectiveView === "editor") onToggle3DView?.(false);
              onViewModeChange("performance");
            }}
            title={dict.views.performance}
          >{dict.views.performance.replace(/\s*\([^)]*\)$/, "")}</button>
          {onToggle3DView && (
            <button
              type="button"
              aria-pressed={Boolean(is3DView && effectiveView !== "editor" && effectiveView !== "score")}
              className={is3DView && effectiveView !== "editor" && effectiveView !== "score" ? "is-active" : ""}
              onClick={() => {
                if (effectiveView === "editor" || effectiveView === "score") {
                  onViewModeChange("performance");
                  onToggle3DView(true);
                } else {
                  onToggle3DView(!is3DView);
                }
              }}
              title={dict.views.view3D}
              data-testid="studio-3d-view-toggle"
            >{dict.shell.view3DShort}</button>
          )}
          <button
            type="button"
            aria-pressed={effectiveView === "play_along"}
            className={effectiveView === "play_along" ? "is-active" : ""}
            onClick={() => onViewModeChange("play_along")}
            title={dict.playback.playAlong}
          >{dict.playback.playAlong === "Play-along" ? "Play along" : dict.playback.playAlong}</button>
          <button
            type="button"
            aria-pressed={effectiveView === "editor"}
            className={effectiveView === "editor" ? "is-active" : ""}
            onClick={() => {
              if (effectiveView === "editor") onToggle3DView?.(false);
              onViewModeChange("editor");
            }}
            title={dict.views.fingering}
          >{dict.views.fingering}</button>
          <button
            type="button"
            aria-pressed={effectiveView === "score"}
            className={effectiveView === "score" ? "is-active" : ""}
            onClick={() => onViewModeChange("score")}
            title={dict.views.score}
            data-testid="studio-view-score"
          >{dict.views.score}</button>
        </div>

        {headerAddon && <div className="studio-header-addon" hidden={effectiveView !== "editor"}>{headerAddon}</div>}

        <div className="studio-header-spacer" />

        {effectiveView !== "editor" && effectiveView !== "score" && onToggle3DView && (
          <div
            className="studio-header-camera-hud"
            data-testid="studio-header-camera-hud"
            role="toolbar"
            aria-label="Scene dimension and camera controls"
          >
            <div className="studio-camera-hud__mode-group" role="group" aria-label="Dimension mode">
              <button
                type="button"
                className={`studio-camera-hud__btn ${!is3DView ? "is-active" : ""}`}
                aria-pressed={!is3DView}
                onClick={() => onToggle3DView(false)}
                title={dict.views.view2D}
              >
                2D
              </button>
              <button
                type="button"
                className={`studio-camera-hud__btn ${is3DView ? "is-active" : ""}`}
                aria-pressed={is3DView}
                onClick={() => onToggle3DView(true)}
                title={dict.views.view3D}
              >
                3D
              </button>
            </div>
            {is3DView && onCamera3DPresetChange && (
              <div className="studio-camera-hud__preset-group" role="group" aria-label="3D camera presets">
                {CAMERA_PRESETS.map((preset) => {
                  const isActivePreset = !activeCustomCameraId && camera3DPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`studio-camera-hud__btn ${isActivePreset ? "is-active" : ""}`}
                      aria-pressed={isActivePreset}
                      onClick={() => onCamera3DPresetChange(preset.id)}
                      title={preset.title}
                    >
                      <span className="studio-camera-hud__btn-full">{preset.label}</span>
                      <span className="studio-camera-hud__btn-short">{preset.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {is3DView && onToggleAutoFitActiveKeys && (
              <button
                type="button"
                className={`studio-camera-hud__btn studio-camera-hud__autofit-btn ${autoFitActiveKeys && !activeCustomCameraId ? "is-active" : ""}`}
                aria-pressed={Boolean(autoFitActiveKeys && !activeCustomCameraId)}
                onClick={() => onToggleAutoFitActiveKeys(!autoFitActiveKeys)}
                title={dict.views.fitActiveKeysHint}
                aria-label={dict.views.fitActiveKeys}
                data-testid="studio-autofit-keys-toggle"
              >
                <Maximize2 size={12} aria-hidden="true" />
                <span className="studio-camera-hud__btn-full">{dict.views.fitActiveKeysShort}</span>
              </button>
            )}
            {is3DView && onSaveCustomCameraView && onSelectCustomCameraView && (
              <CustomCameraMenu
                views={customCameraViews}
                activeViewId={activeCustomCameraId}
                onSelect={onSelectCustomCameraView}
                onSaveNew={onSaveCustomCameraView}
                onUpdate={onUpdateCustomCameraView}
                onRename={onRenameCustomCameraView}
                onDelete={onDeleteCustomCameraView}
                onResetDefault={onResetLearnCamera}
              />
            )}
            {is3DView && onCamera3DPresetChange && (
              <label className="studio-camera-hud__mobile-preset">
                <span className="studio-sr-only">3D camera preset</span>
                <select
                  name="studio-mobile-camera-preset"
                  aria-label="3D camera preset"
                  value={activeCustomCameraId ? `custom:${activeCustomCameraId}` : camera3DPreset}
                  onChange={(event) => {
                    const raw = event.currentTarget.value;
                    if (raw.startsWith("custom:")) {
                      onSelectCustomCameraView?.(raw.slice(7));
                      return;
                    }
                    const preset = CAMERA_PRESETS.find(({ id }) => id === raw)?.id;
                    if (preset) onCamera3DPresetChange(preset);
                  }}
                >
                  {CAMERA_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>{preset.label}</option>
                  ))}
                  {customCameraViews.length > 0 && (
                    <optgroup label={dict.views.customViews}>
                      {customCameraViews.map((view) => (
                        <option key={view.id} value={`custom:${view.id}`}>{view.name}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>
            )}
          </div>
        )}

        <div className="studio-save-state" data-kind={status.kind} aria-label={`Project status: ${status.message}`}>
          {status.kind === "saved" ? <CircleCheck size={15} />
            : status.kind === "error" || status.kind === "warning" ? <CircleAlert size={15} />
              : status.kind === "loading" || status.kind === "calculating" || status.kind === "saving"
                ? <LoaderCircle className="studio-spin" size={15} /> : <CircleDot size={15} />}
          <span>{status.kind === "saved" ? dict.shell.statusSaved : status.kind === "modified" ? dict.shell.statusModified : status.kind === "saving" ? dict.shell.statusSaving : status.kind === "loading" ? dict.shell.statusLoading : status.kind === "calculating" ? dict.shell.statusCalculating : status.kind === "warning" ? dict.shell.statusWarning : status.kind === "error" ? dict.shell.statusError : dict.shell.statusReady}</span>
        </div>

        <div className="studio-menu-group studio-help-menu" ref={menu === "help" ? activeMenuRef : undefined}>
          <button
            className={`studio-icon-button studio-help-button ${menu === "help" ? "is-open" : ""}`}
            type="button"
            onClick={() => toggleMenu("help")}
            aria-label={dict.header.help}
            aria-haspopup="menu"
            aria-expanded={menu === "help"}
            ref={helpMenuTriggerRef}
            title={dict.header.help}
          ><CircleHelp size={18} aria-hidden="true" /></button>
          {!focusMode && menu === "help" && (
            renderMenuPopover("studio-menu-right", dict.header.help, <>
              <span className="studio-menu-label">{dict.header.help}</span>
              <MenuItem icon={<Keyboard />} onClick={() => chooseFromMenu(() => setShortcutsOpen(true), false)}>
                {dict.header.keyboardShortcuts}
              </MenuItem>
              <MenuItem icon={<Piano />} onClick={() => chooseFromMenu(() => setAboutOpen(true), false)}>
                {dict.header.about}
              </MenuItem>
            </>)
          )}
        </div>
      </header>

      <div className="studio-tool-rail" role="group" aria-label={dict.rail.label} data-testid="studio-tool-rail" hidden={focusMode} inert={focusMode}>
        <div className="studio-tool-rail-group">
          {onOpenBuiltinMelodies && <button type="button" disabled={busy} onClick={() => { setMenu(null); onOpenBuiltinMelodies(); }} title={dict.welcome.browseMelodies} aria-label={dict.welcome.browseMelodies}><BookOpen size={17} /><span>{dict.rail.library}</span></button>}
          <button type="button" disabled={busy} onClick={() => { setMenu(null); window.dispatchEvent(new Event("learn-catalog")); }} title="Learn" aria-label="Learn"><GraduationCap size={18}/><span>Learn</span></button>
          <button ref={(node) => { panelTriggersRef.current.projects = node; }} type="button" className={effectiveActivePanel === "projects" ? "is-active" : ""} aria-pressed={effectiveActivePanel === "projects"} onClick={(event) => { setMenu(null); openPanel("projects", event.currentTarget); }} title={dict.header.projects} aria-label={dict.header.projects}><PanelLeft size={17} /><span>{dict.header.projects}</span></button>
        </div>
        <div className="studio-tool-rail-divider" aria-hidden="true" />
        <div className="studio-tool-rail-group">
          <button ref={(node) => { panelTriggersRef.current.inspector = node; }} type="button" className={effectiveActivePanel === "inspector" ? "is-active" : ""} aria-pressed={effectiveActivePanel === "inspector"} onClick={(event) => { setMenu(null); openPanel("inspector", event.currentTarget); }} title={dict.header.inspector} aria-label={dict.header.inspector}><PanelRight size={17} /><span>{dict.header.inspector}</span></button>
          <button ref={(node) => { panelTriggersRef.current.practice = node; }} type="button" disabled={!hasProject || !practicePanel || busy} className={effectiveActivePanel === "practice" ? "is-active" : ""} aria-pressed={effectiveActivePanel === "practice"} onClick={(event) => { setMenu(null); openPanel("practice", event.currentTarget); }} title={!hasProject ? dict.rail.practiceUnavailable : busy ? dict.common.loading : dict.rail.openPractice} aria-label={dict.rail.practice}><Bookmark size={17} /><span>{dict.rail.practice}</span></button>
        </div>
        <div className="studio-tool-rail-divider" aria-hidden="true" />
        <div className="studio-tool-rail-group" role="group" aria-label={dict.shell.settingsGroupLabel}>
          <div className="studio-menu-group studio-export-menu" ref={menu === "export" ? activeMenuRef : undefined}>
            <button
              type="button"
              className={`studio-rail-export-button ${menu === "export" ? "is-open" : ""}`}
              aria-label={dict.shell.export}
              title={dict.shell.export}
              aria-haspopup="menu"
              aria-expanded={menu === "export"}
              ref={exportMenuTriggerRef}
              onClick={() => toggleMenu("export")}
            ><Download size={17} /><span>{dict.shell.export}</span>
            </button>
            {!focusMode && menu === "export" && (
              renderMenuPopover("studio-menu-right", dict.shell.export, <>
                <span className="studio-menu-label">{dict.shell.exportProject}</span>
                <MenuItem icon={<Activity />} disabled={!canExportProject || !onExportMidi} onClick={() => onExportMidi && chooseFromMenu(onExportMidi)}>{dict.shell.exportFingeredMidi}</MenuItem>
                <MenuItem icon={<Download />} disabled={!canExportProject || !onExportPackage} onClick={() => onExportPackage && chooseFromMenu(onExportPackage)}>{dict.shell.exportProjectPackage}</MenuItem>
                <span className="studio-menu-divider" />
                <MenuItem
                  icon={<Activity />}
                  disabled={!canExportProject || !onExportVideo || Boolean(videoExportUnavailableReason)}
                  onClick={() => onExportVideo && chooseFromMenu(onExportVideo)}
                >
                  {dict.shell.exportPerformanceVideo}
                </MenuItem>
                {videoExportUnavailableReason && <span id="studio-video-export-reason" className="studio-menu-label">{videoExportUnavailableReason}</span>}
              </>)
            )}
          </div>

          {onOpenPianist && <button className="studio-rail-pianist-button" type="button" onClick={onOpenPianist} aria-label="Open pianist settings" title={dict.header.pianistProfile}><UserRound size={17} /><span>{dict.shell.profile}</span></button>}
          {onOpenPreferences && <button className="studio-rail-preferences-button" type="button" onClick={onOpenPreferences} aria-label="Open preferences" title={dict.header.preferences}><Settings2 size={17} /><span>{dict.header.preferences}</span></button>}
        </div>
        <div className="studio-tool-rail-divider" aria-hidden="true" />
        <button ref={focusTriggerRef} type="button" className="studio-focus-toggle" disabled={focusModeDisabled} aria-pressed={focusMode} onClick={enterFocusMode} title={focusModeDisabled && focusModeDisabledReason ? focusModeDisabledReason : dict.header.focusMode} aria-label={dict.header.focusMode}><Activity size={17} /><span>{dict.rail.focus}</span></button>
      </div>

      <main className="studio-main" data-testid="studio-main" style={mainStyle}>
        {shownDock && pinnedSide === "left" && (
          <StudioPanel side="left" title={getPanelTitle(shownDock)} pinned panel={shownDock} hidden={focusMode} onClose={closePanel} onPin={setPanelPinned} resizeHandle={resizeHandle("left")}>
            {getPanelContent(shownDock)}
          </StudioPanel>
        )}
        <section ref={focusWorkspaceRef} className="studio-workspace" aria-label="Studio workspace" tabIndex={-1} data-testid="studio-workspace-focus-target">
          <div className={`studio-workspace-content view-${effectiveView}`} data-testid="studio-workspace-content">
            {workspaceContent}
          </div>
        </section>
        {shownDock && pinnedSide === "right" && (
          <StudioPanel side="right" title={getPanelTitle(shownDock)} pinned panel={shownDock} hidden={focusMode} onClose={closePanel} onPin={setPanelPinned} resizeHandle={resizeHandle("right")}>
            {getPanelContent(shownDock)}
          </StudioPanel>
        )}
        {overlayPanel && (
          <StudioPanel
            side={overlaySide}
            title={getPanelTitle(overlayPanel)}
            pinned={preferences.pinnedSide === overlaySide}
            panel={overlayPanel}
            hidden={focusMode}
            onClose={closePanel}
            onPin={setPanelPinned}
            resizeHandle={resizeHandle(overlaySide)}
            className="is-overlay"
            width={activeWidth}
          >{getPanelContent(overlayPanel)}</StudioPanel>
        )}
      </main>

      {mobilePanel && (
        <Dialog.Root open onOpenChange={(open) => { if (!open) closePanel(); }}>
          <Dialog.Portal>
            <Dialog.Overlay className="studio-sheet-overlay" />
            <Dialog.Content
              className="studio-mobile-sheet"
              data-testid={`${mobilePanel}-panel`}
              aria-describedby="studio-sheet-description"
              onOpenAutoFocus={(event) => {
                if (!responsiveSheetTransitionRef.current) return;
                responsiveSheetTransitionRef.current = false;
                event.preventDefault();
              }}
              onCloseAutoFocus={(event) => {
                if (responsiveSheetTransitionRef.current) {
                  responsiveSheetTransitionRef.current = false;
                  event.preventDefault();
                  return;
                }
                event.preventDefault();
                window.requestAnimationFrame(() => {
                  if (panelReturnFocusRef.current?.isConnected) panelReturnFocusRef.current.focus();
                });
              }}
            >
              <div className="studio-panel-heading">
                <div className="studio-panel-heading-copy">
                  <Dialog.Title className="studio-panel-heading-title">{getPanelTitle(mobilePanel)}</Dialog.Title>
                  <Dialog.Description className="studio-panel-heading-description" id="studio-sheet-description">
                    {mobilePanel === "practice" ? dict.practice.panelDescription : dict.common.workspacePanel}
                  </Dialog.Description>
                </div>
                <button type="button" className="studio-panel-control" aria-label={(preferences.pinnedSide === (mobilePanel === "projects" ? "left" : "right") ? dict.header.unpinNamedPanel : dict.header.pinNamedPanel).replace("{panel}", getPanelTitle(mobilePanel))} title={(preferences.pinnedSide === (mobilePanel === "projects" ? "left" : "right") ? dict.header.unpinPanel : dict.header.pinPanel)} onClick={() => setPanelPinned(mobilePanel, mobilePanel === "projects" ? "left" : "right")}>{preferences.pinnedSide === (mobilePanel === "projects" ? "left" : "right") ? <PinOff size={15} /> : <Pin size={15} />}</button>
                <Dialog.Close className="studio-panel-control" aria-label={dict.common.closePanel} title={dict.common.closePanel}><X size={17} /></Dialog.Close>
              </div>
              <div className="studio-panel-body">{getPanelContent(mobilePanel)}</div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}

      {focusMode && <>
        <span className="studio-focus-hint" role="status" data-testid="studio-focus-hint">{dict.shell.focusExitHint}</span>
        <button type="button" className="studio-focus-exit" aria-label={dict.shell.focusExit} title={dict.shell.focusExitWithShortcut} onClick={exitFocusMode}><X size={17} aria-hidden="true" /></button>
      </>}
      {transport && <div className="studio-transport" hidden={focusMode} inert={focusMode}>{transport}</div>}
      <footer className="studio-statusbar" data-testid="studio-status" hidden={focusMode} inert={focusMode}>
        <StatusIcon kind={status.kind} />
        <button type="button" className="studio-status-message" title={status.message} aria-label={`Open diagnostics: ${status.message}`} onClick={openDiagnostics}>{status.message}</button>
        <span className="studio-sr-only" role="status" aria-live="polite" aria-atomic="true">{status.message}</span>
        {scoreDraftPending && <span className="studio-sr-only" aria-live="polite" aria-atomic="true">{dict.scoreEditor.draftNotAppliedStatus}</span>}
        {typeof status.progress === "number" && Number.isFinite(status.progress) && (status.kind === "loading" || status.kind === "calculating") && (
          <div className="studio-status-progress" role="progressbar" aria-label={status.details || status.message} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPercent}>
            <span style={{ width: `${progressPercent}%` }} />
          </div>
        )}
        {status.details && <button type="button" className="studio-status-details" title={status.details} aria-label={`Open diagnostics: ${status.details}`} onClick={openDiagnostics}>{status.details}</button>}
        {preferenceSaveError && <span className="studio-preference-warning" title={dict.shell.layoutNotSavedTitle}>{dict.shell.layoutNotSaved}</span>}
        <span className="studio-status-spacer" />
        <span className="studio-status-label" data-testid={scoreDraftPending && status.kind === "saved" ? "score-draft-status" : undefined}>{scoreDraftPending && status.kind === "saved"
          ? dict.scoreEditor.draftNotAppliedStatus
          : status.kind === "saved" ? dict.shell.allChangesSaved : status.kind === "modified" ? dict.shell.unsavedChanges : status.kind === "error" ? dict.shell.needsAttention : "PianoMotion Studio"}</span>
        {scoreDraftPending && status.kind !== "saved" && <span className="studio-status-draft" data-testid="score-draft-status">{dict.scoreEditor.draftNotAppliedStatus}</span>}
        {footerAddon && <div className="studio-footer-addon">{footerAddon}</div>}
      </footer>
      {dialogs && <div className="studio-fullscreen-screen">{dialogs}</div>}
      <KeyboardShortcutsDialog
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
        onReturnFocus={() => helpMenuTriggerRef.current?.focus({ preventScroll: true })}
        dict={dict}
      />
      <AboutDialog
        open={aboutOpen}
        onOpenChange={setAboutOpen}
        onReturnFocus={() => helpMenuTriggerRef.current?.focus({ preventScroll: true })}
        dict={dict}
      />
    </div>
  );
}

function MenuItem({
  icon,
  children,
  disabled = false,
  onClick,
}: {
  icon: ReactNode;
  children: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button className="studio-menu-item" type="button" role="menuitem" disabled={disabled} onClick={onClick}>
      <span className="studio-menu-item-icon" aria-hidden="true">{icon}</span><span>{children}</span>
    </button>
  );
}

function KeyboardShortcutsDialog({
  open,
  onOpenChange,
  onReturnFocus,
  dict,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReturnFocus: () => void;
  dict: TranslationDictionary;
}) {
  const shortcuts = getEditorShortcuts(dict);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="studio-shortcuts-overlay" />
        <Dialog.Content
          className="studio-shortcuts-dialog"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            window.requestAnimationFrame(onReturnFocus);
          }}
        >
          <div className="studio-shortcuts-dialog__heading">
            <Dialog.Title>{dict.header.keyboardShortcuts}</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="studio-icon-button" aria-label="Close keyboard shortcuts" title={dict.common.close}>
                <X size={17} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>
          <Dialog.Description className="studio-shortcuts-dialog__description">
            {dict.shell.shortcutsDescription}
          </Dialog.Description>
          <dl className="studio-shortcuts-list">
            {shortcuts.map((shortcut) => (
              <div key={shortcut.key} className="studio-shortcuts-list__row">
                <dt><kbd>{shortcut.key}</kbd></dt>
                <dd>{shortcut.description}</dd>
              </div>
            ))}
          </dl>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const ABOUT_GITHUB_URL = "https://github.com/shafranek-js";
const ABOUT_LINKEDIN_URL = "https://www.linkedin.com/in/grabovsky/";
const ABOUT_EMAIL = "pavel.p.popovic@gmail.com";
const ABOUT_TELEGRAM_URL = "https://t.me/jsx_xsj";
const ABOUT_LICENSE_URL = "https://github.com/shafranek-js/pianomotion-studio/blob/main/LICENSE";

function AboutDialog({
  open,
  onOpenChange,
  onReturnFocus,
  dict,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReturnFocus: () => void;
  dict: TranslationDictionary;
}) {
  const shortBuildId = /^[a-f0-9]{24}$/.test(studioBuildId) ? studioBuildId.slice(0, 8) : "";

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="studio-shortcuts-overlay" />
        <Dialog.Content
          className="studio-shortcuts-dialog studio-about-dialog"
          data-testid="studio-about-dialog"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            window.requestAnimationFrame(onReturnFocus);
          }}
        >
          <div className="studio-about-card">
            <div className="studio-about-brand">
              <span className="studio-about-brand__mark" aria-hidden="true">
                <Piano size={20} strokeWidth={1.8} />
              </span>
              <span className="studio-about-brand__name">PianoMotion Studio</span>
            </div>

            <Dialog.Title className="studio-sr-only">{dict.header.about}</Dialog.Title>

            <div className="studio-about-version">
              <span>v{clientPackage.version}</span>
              {shortBuildId && <span className="studio-about-version__build">({shortBuildId})</span>}
            </div>

            <Dialog.Description className="studio-about-description">
              {dict.header.aboutDescription}
            </Dialog.Description>

            <div className="studio-about-links">
              <a
                href={ABOUT_GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="studio-about-link"
              >
                <svg viewBox="0 0 24 24" className="studio-about-link__icon" fill="currentColor" aria-hidden="true">
                  <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
                </svg>
                <div className="studio-about-link__body">
                  <div className="studio-about-link__title">GitHub</div>
                  <div className="studio-about-link__meta">github.com/shafranek-js</div>
                </div>
              </a>

              <a
                href={ABOUT_LINKEDIN_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="studio-about-link"
              >
                <svg viewBox="0 0 24 24" className="studio-about-link__icon studio-about-link__icon--linkedin" fill="currentColor" aria-hidden="true">
                  <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
                </svg>
                <div className="studio-about-link__body">
                  <div className="studio-about-link__title">LinkedIn</div>
                  <div className="studio-about-link__meta">linkedin.com/in/grabovsky</div>
                </div>
              </a>

              <a
                href={`mailto:${ABOUT_EMAIL}`}
                className="studio-about-link"
              >
                <svg viewBox="0 0 24 24" className="studio-about-link__icon" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="m3 7 9 6 9-6" />
                </svg>
                <div className="studio-about-link__body">
                  <div className="studio-about-link__title">Email</div>
                  <div className="studio-about-link__meta">{ABOUT_EMAIL}</div>
                </div>
              </a>

              <a
                href={ABOUT_TELEGRAM_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="studio-about-link"
              >
                <svg viewBox="0 0 24 24" className="studio-about-link__icon studio-about-link__icon--telegram" fill="currentColor" aria-hidden="true">
                  <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
                </svg>
                <div className="studio-about-link__body">
                  <div className="studio-about-link__title">Telegram</div>
                  <div className="studio-about-link__meta">t.me/jsx_xsj</div>
                </div>
              </a>
            </div>

            <div className="studio-about-footer">
              <a
                href={ABOUT_LICENSE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="studio-about-license"
              >
                {dict.header.aboutLicense}
              </a>
              <Dialog.Close asChild>
                <button type="button" className="studio-about-close">
                  {dict.common.close}
                </button>
              </Dialog.Close>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function StudioPanel({
  side,
  title,
  pinned,
  hidden = false,
  panel,
  onClose,
  onPin,
  resizeHandle,
  className = "",
  width,
  children,
}: {
  side: ResizeSide;
  title: string;
  pinned: boolean;
  hidden?: boolean;
  panel: PanelKind;
  onClose: () => void;
  onPin: (panel: PanelKind, side: ResizeSide) => void;
  resizeHandle: ReactNode;
  className?: string;
  width?: number;
  children: ReactNode;
}) {
  const { dict } = useI18n();
  const style = width ? { width: `${width}px` } : undefined;
  const pinAccessibleLabel = (pinned ? dict.header.unpinNamedPanel : dict.header.pinNamedPanel).replace("{panel}", title);
  return (
    <aside className={`studio-panel ${side === "left" ? "side-left" : "side-right"} ${className}`} style={style} aria-label={title} data-testid={`${panel}-panel`} hidden={hidden} inert={hidden}>
      {side === "right" && resizeHandle}
      <div className="studio-panel-heading">
        <h2>{title}</h2>
        <div className="studio-panel-actions">
          <button type="button" className="studio-panel-control" aria-label={pinAccessibleLabel} title={pinAccessibleLabel} onClick={() => onPin(panel, side)}>{pinned ? <PinOff size={15} /> : <Pin size={15} />}</button>
          <button type="button" className="studio-panel-control" aria-label={dict.common.closePanel} title={dict.common.closePanel} onClick={onClose}><X size={16} /></button>
        </div>
      </div>
      <div className="studio-panel-body">{children}</div>
      {side === "left" && resizeHandle}
    </aside>
  );
}

function StatusIcon({ kind }: { kind: StudioShellProps["status"]["kind"] }) {
  if (kind === "saved") return <Check size={13} aria-hidden="true" />;
  if (kind === "error" || kind === "warning") return <CircleAlert size={13} aria-hidden="true" />;
  if (kind === "loading" || kind === "calculating" || kind === "saving") return <LoaderCircle size={13} className="studio-spin" aria-hidden="true" />;
  return <CircleDot size={13} aria-hidden="true" />;
}

export default StudioShell;

export interface StudioReleaseDetailsProps {
  version?: string;
  description?: string;
  children?: ReactNode;
}

/** Compact, nonmodal version disclosure for the fixed status bar. */
export function StudioReleaseDetails({
  version = studioReleaseVersion,
  description = "Browser-based piano performance and fingering workspace.",
  children,
}: StudioReleaseDetailsProps) {
  const detailsRef = useRef<HTMLDetailsElement | null>(null);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || !detailsRef.current?.open || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      detailsRef.current.open = false;
      detailsRef.current.querySelector("summary")?.focus();
    };
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (detailsRef.current?.open && !detailsRef.current.contains(event.target as Node)) {
        detailsRef.current.open = false;
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);

  return (
    <details ref={detailsRef} className="studio-release-disclosure">
      <summary aria-label={`Release details, version ${version}`}>
        <span>v{version}</span><ChevronDown size={12} aria-hidden="true" />
      </summary>
      <div className="studio-release-popover" role="region" aria-label="Release details">
        <h2>Release details</h2>
        <strong>{version} · PianoMotion Studio</strong>
        {studioBuildId !== "development" && <p>Build ID: {studioBuildId}</p>}
        {description && <p>{description}</p>}
        {children}
      </div>
    </details>
  );
}
