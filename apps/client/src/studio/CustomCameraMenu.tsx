import { createPortal } from "react-dom";
import { Bookmark, Check, ChevronDown, Pencil, Plus, RefreshCw, RotateCcw, Trash2, X } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useI18n } from "../i18n";
import {
  MAX_CUSTOM_CAMERA_NAME_LENGTH,
  MAX_CUSTOM_CAMERA_VIEWS,
  normalizeCustomCameraName,
  type CustomCameraView,
} from "../settings";

export interface CustomCameraMenuProps {
  views: CustomCameraView[];
  activeViewId: string | null;
  onSelect: (id: string) => void;
  onSaveNew: (name: string) => void;
  onUpdate?: (id: string) => void;
  onRename?: (id: string, name: string) => void;
  onDelete?: (id: string) => void;
  onResetDefault?: () => void;
}

function stopHotkeyPropagation(event: ReactKeyboardEvent<HTMLInputElement>): void {
  event.stopPropagation();
}

export function CustomCameraMenu({
  views,
  activeViewId,
  onSelect,
  onSaveNew,
  onUpdate,
  onRename,
  onDelete,
  onResetDefault,
}: CustomCameraMenuProps) {
  const { dict, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [position, setPosition] = useState({ left: 8, top: 48, ready: false });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  const activeView = activeViewId ? views.find((view) => view.id === activeViewId) ?? null : null;
  const atLimit = views.length >= MAX_CUSTOM_CAMERA_VIEWS;
  const defaultNextName = `${dict.views.customViewDefaultPrefix} ${views.length + 1}`;

  const closeMenu = () => {
    setOpen(false);
    setEditingId(null);
    setEditingName("");
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (editingId) {
        setEditingId(null);
        setEditingName("");
      } else {
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !popoverRef.current?.contains(target)) {
        closeMenu();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, editingId]);

  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    const popover = popoverRef.current;
    if (!trigger || !popover) return;

    const updatePosition = () => {
      const anchor = trigger.getBoundingClientRect();
      const width = popover.getBoundingClientRect().width || 276;
      const height = popover.getBoundingClientRect().height || 220;
      const margin = 8;
      const gap = 6;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const top = Math.min(Math.max(margin, anchor.bottom + gap), Math.max(margin, vh - margin - height));
      const left = Math.min(Math.max(margin, anchor.right - width), Math.max(margin, vw - margin - width));
      setPosition((current) =>
        current.left === left && current.top === top && current.ready ? current : { left, top, ready: true },
      );
    };

    updatePosition();
    window.addEventListener("resize", updatePosition, { passive: true });
    window.addEventListener("scroll", updatePosition, { passive: true, capture: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updatePosition);
    ro?.observe(trigger);
    ro?.observe(popover);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      ro?.disconnect();
    };
  }, [open, views.length, editingId]);

  useEffect(() => {
    if (!editingId) return;
    const frame = window.requestAnimationFrame(() => {
      renameInputRef.current?.focus({ preventScroll: true });
      renameInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editingId]);

  const handleSaveSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (atLimit) return;
    const cleaned = normalizeCustomCameraName(draftName) || defaultNextName;
    onSaveNew(cleaned);
    setDraftName("");
  };

  const handleCommitRename = (id: string) => {
    const cleaned = normalizeCustomCameraName(editingName);
    if (cleaned) {
      onRename?.(id, cleaned);
    }
    setEditingId(null);
    setEditingName("");
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`studio-camera-hud__btn studio-camera-hud__custom-trigger ${activeView ? "is-active" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={dict.views.customViews}
        title={activeView ? `${activeView.name} — ${dict.views.customViewsHint}` : dict.views.customViewsHint}
        data-testid="studio-custom-camera-trigger"
        onClick={() => {
          setOpen((current) => {
            if (current) {
              setEditingId(null);
              setEditingName("");
              return false;
            }
            return true;
          });
        }}
      >
        {activeView ? (
          <Bookmark size={12} aria-hidden="true" />
        ) : views.length > 0 ? (
          <Bookmark size={12} aria-hidden="true" />
        ) : (
          <Plus size={12} aria-hidden="true" />
        )}
        <span className="studio-camera-hud__custom-label">
          {activeView ? activeView.name : dict.views.customViewsShort}
        </span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            className="studio-custom-camera-popover"
            role="dialog"
            aria-label={dict.views.customViews}
            data-testid="studio-custom-camera-popover"
            style={{
              left: `${position.left}px`,
              top: `${position.top}px`,
              visibility: position.ready ? "visible" : "hidden",
            }}
          >
            <div className="studio-custom-camera__header">
              <span className="studio-custom-camera__title">{dict.views.customViews}</span>
              <span className="studio-custom-camera__count">
                {views.length}/{MAX_CUSTOM_CAMERA_VIEWS}
              </span>
            </div>
            <p className="studio-custom-camera__hint">{dict.views.customViewsHint}</p>

            <form className="studio-custom-camera__form" onSubmit={handleSaveSubmit}>
              <input
                ref={inputRef}
                name="custom-camera-new-name"
                type="text"
                className="studio-custom-camera__input"
                value={draftName}
                maxLength={MAX_CUSTOM_CAMERA_NAME_LENGTH}
                placeholder={dict.views.customViewNamePlaceholder}
                aria-label={dict.views.customViewNamePlaceholder}
                disabled={atLimit}
                data-testid="custom-camera-name-input"
                onChange={(event) => setDraftName(event.currentTarget.value)}
                onKeyDown={stopHotkeyPropagation}
                onKeyUp={stopHotkeyPropagation}
              />
              <button
                type="submit"
                className="studio-custom-camera__save-btn"
                disabled={atLimit}
                data-testid="custom-camera-save-btn"
              >
                <Plus size={13} aria-hidden="true" />
                <span>{dict.views.saveCurrentView}</span>
              </button>
            </form>

            {atLimit && (
              <p className="studio-custom-camera__limit">
                {t("views.customViewLimitReached", { max: MAX_CUSTOM_CAMERA_VIEWS })}
              </p>
            )}

            <div className="studio-custom-camera__list" role="list">
              {views.length === 0 ? (
                <div className="studio-custom-camera__empty">{dict.views.customViewsEmpty}</div>
              ) : (
                views.map((item) => {
                  const isActive = item.id === activeViewId;
                  const isEditing = editingId === item.id;
                  return (
                    <div
                      key={item.id}
                      role="listitem"
                      className={`studio-custom-camera__row ${isActive ? "is-active" : ""}`}
                      data-testid="custom-camera-item"
                      data-custom-camera-id={item.id}
                    >
                      {isEditing ? (
                        <div className="studio-custom-camera__edit-row">
                          <input
                            ref={renameInputRef}
                            name="custom-camera-rename"
                            type="text"
                            className="studio-custom-camera__input"
                            value={editingName}
                            maxLength={MAX_CUSTOM_CAMERA_NAME_LENGTH}
                            aria-label={dict.views.renameCustomView}
                            data-testid="custom-camera-rename-input"
                            onChange={(event) => setEditingName(event.currentTarget.value)}
                            onKeyDown={(event) => {
                              event.stopPropagation();
                              if (event.key === "Enter") {
                                event.preventDefault();
                                handleCommitRename(item.id);
                              } else if (event.key === "Escape") {
                                event.preventDefault();
                                setEditingId(null);
                                setEditingName("");
                              }
                            }}
                            onKeyUp={stopHotkeyPropagation}
                          />
                          <button
                            type="button"
                            className="studio-custom-camera__icon-btn"
                            aria-label={dict.common.save}
                            title={dict.common.save}
                            onClick={() => handleCommitRename(item.id)}
                          >
                            <Check size={13} />
                          </button>
                          <button
                            type="button"
                            className="studio-custom-camera__icon-btn"
                            aria-label={dict.common.cancel}
                            title={dict.common.cancel}
                            onClick={() => {
                              setEditingId(null);
                              setEditingName("");
                            }}
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="studio-custom-camera__select"
                            aria-pressed={isActive}
                            onClick={() => {
                              onSelect(item.id);
                              closeMenu();
                            }}
                            title={item.name}
                          >
                            <span className="studio-custom-camera__name">{item.name}</span>
                          </button>
                          <div className="studio-custom-camera__actions">
                            {onUpdate && (
                              <button
                                type="button"
                                className="studio-custom-camera__icon-btn"
                                aria-label={dict.views.updateCustomView}
                                title={dict.views.updateCustomView}
                                data-testid="custom-camera-update-btn"
                                onClick={() => onUpdate(item.id)}
                              >
                                <RefreshCw size={13} />
                              </button>
                            )}
                            {onRename && (
                              <button
                                type="button"
                                className="studio-custom-camera__icon-btn"
                                aria-label={dict.views.renameCustomView}
                                title={dict.views.renameCustomView}
                                data-testid="custom-camera-rename-btn"
                                onClick={() => {
                                  setEditingId(item.id);
                                  setEditingName(item.name);
                                }}
                              >
                                <Pencil size={13} />
                              </button>
                            )}
                            {onDelete && (
                              <button
                                type="button"
                                className="studio-custom-camera__icon-btn is-danger"
                                aria-label={dict.common.delete}
                                title={dict.common.delete}
                                data-testid="custom-camera-delete-btn"
                                onClick={() => onDelete(item.id)}
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>
            {onResetDefault && (
              <button
                type="button"
                className="studio-custom-camera__reset-btn"
                data-testid="custom-camera-reset-learn-btn"
                onClick={() => {
                  onResetDefault();
                  closeMenu();
                }}
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>{dict.views.resetToTopDown}</span>
              </button>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
