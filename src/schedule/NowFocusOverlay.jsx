import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { closeOverlaySettingsModal, openOverlaySettingsModal, OVERLAY_COLLAPSED_HEIGHT, OVERLAY_EXPANDED_HEIGHT, setOverlayInteractionRegion, startOverlayDrag } from "../desktopWindow.js";
import { getWorkdayCountdown } from "./workday-clock.js";
import styles from "./NowFocusOverlay.module.css";
import ManualTaskForm from "./ManualTaskForm.jsx";
import { recordRuntimeEvent } from "../runtime-log.js";
import {
  blockStatusLabel,
  expandedOverlayHeight,
  formatTime,
  getFocusBlock,
  getScheduleBlocks,
  nextBlockStatus,
  scheduleBlockKind,
  scheduleBlockTitle,
} from "./overlayHelpers.js";
export { OverlaySettingsModal } from "./OverlaySettingsModal.jsx";
import { OverlaySettingsModal } from "./OverlaySettingsModal.jsx";

/** @param {import("react").HTMLAttributes<HTMLElement>} props */
function OverlayTitle({ children, className = "", ...props }) {
  const viewportRef = useRef(/** @type {HTMLElement | null} */ (null));
  const trackRef = useRef(/** @type {HTMLSpanElement | null} */ (null));
  const [marqueeDistance, setMarqueeDistance] = useState(0);

  useEffect(() => {
    const measure = () => {
      const viewport = viewportRef.current;
      const track = trackRef.current;
      if (!viewport || !track) return;
      setMarqueeDistance(Math.max(0, Math.ceil(track.scrollWidth - viewport.clientWidth)));
    };
    const frame = window.requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    if (observer && viewportRef.current) observer.observe(viewportRef.current);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [children]);

  const moving = marqueeDistance > 0;
  return (
    <strong ref={viewportRef} className={[styles.title, className].filter(Boolean).join(" ")} {...props}>
      <span
        ref={trackRef}
        className={[styles.titleTrack, moving ? styles.titleTrackMoving : ""].filter(Boolean).join(" ")}
        style={moving ? { "--marquee-distance": `${marqueeDistance}px` } : undefined}
      >
        {children}
      </span>
    </strong>
  );
}

/** @param {import("./ui-types").ScheduleItemProps} props */
function OverlayScheduleItem({ block, reporting = false, privateMode, onMove, canDiscard = false, onStatusChange, onOpenTaskPath, onScheduleDragStart, onKeyboardMove, draggingBlockId, dropTargetId, dropPosition, swapRole, swapDirection, suppressClickRef }) {
  const kind = scheduleBlockKind(block);
  const status = block?.status;
  const actionable = kind === "focus" && !["completed", "deferred", "skipped"].includes(status || "planned");
  const start = formatTime(block?.startAt ?? block?.start ?? block?.startTime);
  const title = privateMode && kind === "focus" ? "집중 시간" : scheduleBlockTitle(block);
  const launchPath = String(block?.launchPath || block?.taskMetadata?.launchPath || "").trim();
  const label = start;
  const draggable = !reporting && kind === "focus" && (canDiscard || actionable && typeof onMove === "function");
  const clickable = kind === "focus" && typeof onStatusChange === "function";
  const handleKeyDown = (/** @type {import("react").KeyboardEvent<HTMLLIElement>} */ event) => {
    if (draggable && actionable && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault();
      onKeyboardMove?.(block.id, event.key);
      return;
    }
    if (clickable && ["Enter", " "].includes(event.key)) {
      event.preventDefault();
      onStatusChange?.(block.id, nextBlockStatus(status));
    }
  };
  const handleClick = (/** @type {import("react").MouseEvent<HTMLLIElement>} */ event) => {
    if (!clickable) return;
    if (suppressClickRef.current) {
      event.preventDefault();
      suppressClickRef.current = false;
      return;
    }
    onStatusChange?.(block.id, nextBlockStatus(status));
  };

  const handleContextMenu = (/** @type {import("react").MouseEvent<HTMLLIElement>} */ event) => {
    event.preventDefault();
    if (!launchPath) return;
    void onOpenTaskPath?.(launchPath, title);
  };

  return (
    <li
      className={[styles.compactBlock, styles[kind], status === "completed" ? styles.completed : "", draggingBlockId === block?.id ? styles.dragging : "", dropTargetId === block?.id ? styles.dropTarget : "", dropTargetId === block?.id && dropPosition ? styles[`drop${dropPosition[0].toUpperCase()}${dropPosition.slice(1)}`] : "", swapRole === "source" ? styles.swapSource : "", swapRole === "target" ? styles.swapTarget : "", swapRole === "target" && swapDirection ? styles[`swapTarget${swapDirection[0].toUpperCase()}${swapDirection.slice(1)}`] : ""].filter(Boolean).join(" ")}
      data-testid={`now-focus-overlay-block-${block?.id ?? "unknown"}`}
      data-block-id={block?.id ?? ""}
      data-has-launch-path={launchPath ? "true" : "false"}
      data-drag-enabled={draggable ? "true" : "false"}
      data-dragging={draggingBlockId === block?.id ? "true" : "false"}
      data-drop-target={dropTargetId === block?.id ? "true" : "false"}
      data-drop-position={dropTargetId === block?.id ? dropPosition || "" : ""}
      data-swap-role={swapRole || ""}
      data-status={status || "planned"}
      role={clickable ? "button" : undefined}
      aria-busy={reporting || undefined}
      aria-label={clickable ? `${title} · ${blockStatusLabel(status)} · 클릭하여 상태 변경${launchPath ? " · 우클릭하여 파일 열기" : ""}` : title}
      title={launchPath ? "우클릭하여 연결된 파일 열기" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={handleKeyDown}
      onClick={clickable ? handleClick : undefined}
      onContextMenu={handleContextMenu}
      onPointerDown={draggable ? (event) => onScheduleDragStart(event, block) : undefined}
      onMouseDown={draggable ? (event) => onScheduleDragStart(event, block) : undefined}
      data-tauri-drag-region="false"
    >
      <div className={styles.compactBlockTop}>
        {label ? <span className={styles.compactBlockTime}>{label}</span> : <span aria-hidden="true" />}
        <span className={styles.compactBlockMeta}>
          {launchPath ? <span className={styles.launchBadge} aria-hidden="true" title="우클릭하여 연결된 파일 열기">↗</span> : null}
          {clickable ? <span className={styles.compactBlockStatus} data-testid={`now-focus-overlay-status-${block.id}`}>{blockStatusLabel(status)}</span> : null}
        </span>
      </div>
      <OverlayTitle className={styles.compactBlockTitle} title={title} aria-label={title}>{title}</OverlayTitle>
    </li>
  );
}


/**
 * A deliberately quiet, always-visible surface for the desktop corner.
 * It owns no timer or state: the host decides which block is current.
 */
/** @param {import("./ui-types").OverlayProps} props */
export default function NowFocusOverlay({ schedule, nowFocus, onReportBlock, onOpenTaskPath, pendingReportIds = [], onAddManualTask, onMoveBlock, onDiscardBlock, settingsOpen = false, archiveOpen = false, onCloseMemoArchive, onOpenSettings, onOpenMemoArchive, onCloseSettings, onSaveSettings, onRefreshWidget, refreshingWidget = false, privateMode = false, hoverFade = true, fadeHoldMinutes = 10, fadeHoldActive = false, dailyDefaults = [], onDailyDefaultsChange, dailyDefaultsLoading = false, scheduleSettings = {}, onScheduleSettingsChange, scheduleSettingsLoading = false, appearance = {}, onAppearanceChange, notice = "", storageDirectory = "", onStorageDirectoryChange, storageDirectoryLoading = false, magnetPulse = false }) {
  const modalOpen = settingsOpen;
  const dragRef = useRef(/** @type {{point: {x: number, y: number} | null, inputType: string | null, cleanup: (() => void) | null, suppressClick: boolean}} */ ({ point: null, inputType: null, cleanup: null, suppressClick: false }));
  const pointerDragRef = useRef(/** @type {import("./ui-types").PointerDragState} */ ({ blockId: "", block: null, element: null, inputType: null, pointerId: null, startX: 0, startY: 0, offsetX: 0, offsetY: 0, width: 0, height: 0, started: false, cleanup: null }));
  const suppressCardClickRef = useRef(false);
  const collapsePendingRef = useRef(false);
  const settingsWasOpenRef = useRef(false);
  const swapTimerRef = useRef(/** @type {number | null} */ (null));
  const flipRectsRef = useRef(/** @type {Map<string, {left: number, top: number}>} */ (new Map()));
  const flipAnimationsRef = useRef(/** @type {Set<Animation>} */ (new Set()));
  const flipReadyRef = useRef(false);
  const [draggingBlockId, setDraggingBlockId] = useState("");
  const [dropTargetId, setDropTargetId] = useState("");
  const [dropPosition, setDropPosition] = useState("");
  const [dragPreview, setDragPreview] = useState(/** @type {import("./ui-types").DragPreview | null} */ (null));
  const [trashActive, setTrashActive] = useState(false);
  const [swapState, setSwapState] = useState(/** @type {{sourceId: string, targetId: string, direction: string} | null} */ (null));
  const [taskOpen, setTaskOpen] = useState(false);
  const [taskResetSignal, setTaskResetSignal] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [currentTime, setCurrentTime] = useState(() => new Date());
  useEffect(() => () => {
    if (swapTimerRef.current) window.clearTimeout(swapTimerRef.current);
    flipAnimationsRef.current.forEach((animation) => animation.cancel());
    flipAnimationsRef.current.clear();
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const block = getFocusBlock(nowFocus);
  const blocks = useMemo(() => getScheduleBlocks(schedule), [schedule]);
  const todoListMode = schedule?.mode === "todo" || schedule?.timeConfigured === false;
  const blockKind = block?.kind ?? block?.type ?? block?.blockType;
  const isBusy = blockKind === "busy" || blockKind === "calendar";
  const sourceTitle = isBusy ? (block?.hidden ? block?.title ?? "점심시간" : "일정 중") : block?.displayTitle ?? block?.scheduleTitle ?? block?.questTitle ?? block?.taskTitle ?? block?.title ?? "다음 집중 시간 준비 중";
  const title = privateMode && block ? "집중 시간" : sourceTitle;
  const idle = !block;
  const showIdleTitle = idle || todoListMode;
  const start = formatTime(block?.startAt ?? block?.start ?? block?.startTime);
  const end = formatTime(block?.endAt ?? block?.end ?? block?.endTime);
  const timeLabel = start && end ? `${start} — ${end}` : start || end || "";
  const workdayCountdown = getWorkdayCountdown(currentTime);
  // In untimed todo mode the user's active work takes precedence over list
  // order. Completed history stays in the expanded list, but it must never be
  // promoted back into the compact widget as if it were the current task.
  const todoSummaryBlock = blocks.find((item) => scheduleBlockKind(item) === "focus" && item?.status === "in_progress")
    ?? blocks.find((item) => scheduleBlockKind(item) === "focus" && !["completed", "deferred", "skipped"].includes(item?.status || ""));
  const summaryTitle = todoListMode
    ? (todoSummaryBlock ? scheduleBlockTitle(todoSummaryBlock) : "남은 일정이 없습니다.")
    : idle ? workdayCountdown.label : title;
  const targetExpandedHeight = expandedOverlayHeight(blocks.length, taskOpen);
  // The list only becomes scrollable after the native overlay has reached its
  // maximum height. Short schedules grow around every visible card instead.
  const listCanScroll = targetExpandedHeight >= OVERLAY_EXPANDED_HEIGHT;

  useLayoutEffect(() => {
    const nextRects = new Map();
    const nodes = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-testid^="now-focus-overlay-block-"]'));
    if (!expanded) {
      nodes.forEach((node) => {
        const id = node.getAttribute("data-block-id");
        if (id) nextRects.set(id, { left: node.offsetLeft, top: node.offsetTop });
      });
      flipRectsRef.current = nextRects;
      flipReadyRef.current = false;
      return;
    }
    if (!flipReadyRef.current) {
      nodes.forEach((node) => {
        const id = node.getAttribute("data-block-id");
        if (id) nextRects.set(id, { left: node.offsetLeft, top: node.offsetTop });
      });
      flipRectsRef.current = nextRects;
      flipReadyRef.current = true;
      return;
    }
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    nodes.forEach((node) => {
      const id = node.getAttribute("data-block-id");
      if (!id) return;
      // Use list coordinates: expanding the bottom-anchored window must not
      // be mistaken for a task moving inside the list.
      const next = { left: node.offsetLeft, top: node.offsetTop };
      const previous = flipRectsRef.current.get(id);
      if (previous && !reducedMotion && typeof node.animate === "function") {
        const deltaX = previous.left - next.left;
        const deltaY = previous.top - next.top;
        if (Math.abs(deltaX) > 1 || Math.abs(deltaY) > 1) {
          const animation = node.animate(
            [{ transform: `translate(${deltaX}px, ${deltaY}px)` }, { transform: "translate(0, 0)" }],
            { duration: 200, easing: "cubic-bezier(.2, .8, .2, 1)" },
          );
          flipAnimationsRef.current.add(animation);
          animation.finished.catch(() => {}).finally(() => flipAnimationsRef.current.delete(animation));
        }
      }
      nextRects.set(id, next);
    });
    flipRectsRef.current = nextRects;
  }, [blocks, expanded]);

  useLayoutEffect(() => {
    const wasSettingsOpen = settingsWasOpenRef.current;
    settingsWasOpenRef.current = modalOpen;
    if (modalOpen) {
      // A dialog must never share the corner card's collapsing viewport. The
      // native window moves to the screen centre while the underlying card is
      // made inert, so a blur cannot leave a 64px-tall clipped form behind.
      collapsePendingRef.current = false;
      if (taskOpen) {
        setTaskOpen(false);
        setTaskResetSignal((value) => value + 1);
      }
      if (expanded) setExpanded(false);
      void openOverlaySettingsModal().catch((error) => {
        recordRuntimeEvent("settings_modal_open_error", { error: error?.message || String(error) });
        if (archiveOpen) onCloseMemoArchive?.(); else onCloseSettings?.();
        return false;
      });
      return;
    }
    if (wasSettingsOpen) {
      void closeOverlaySettingsModal().catch((error) => {
        recordRuntimeEvent("settings_modal_close_error", { error: error?.message || String(error) });
        return false;
      });
    }
  }, [onCloseSettings, modalOpen]);

  const movableBlocks = useMemo(() => blocks.filter((item) => scheduleBlockKind(item) === "focus" && !["completed", "deferred", "skipped"].includes(item?.status || "")), [blocks]);
  const findDropTarget = (/** @type {number} */ clientX, /** @type {number} */ clientY, sourceId = "") => {
    const element = document.elementFromPoint(clientX, clientY);
    const node = element instanceof Element ? element : null;
    const trash = node?.closest('[data-testid="now-focus-overlay-trash"]');
    if (trash) return { card: null, trash, targetId: "" };
    if (!movableBlocks.some(item => item.id === sourceId)) return { card: null, trash: null, targetId: "" };

    // A narrow exact-card hit area made a perfectly reasonable release in the
    // 6px gap between cards cancel the move. Resolve the entire vertical lane
    // to the nearest *other* open card instead, with a small gutter on every
    // card. The visible before/after rail still describes the exact placement.
    const cards = movableBlocks
      .filter((item) => item.id !== sourceId)
      .map((item) => {
        const card = document.querySelector(`[data-block-id="${CSS.escape(item.id)}"]`);
        return card instanceof HTMLElement ? { card, id: item.id, rect: card.getBoundingClientRect() } : null;
      })
      .filter(item => item !== null);
    const directCard = node?.closest("[data-block-id]");
    const directId = directCard?.getAttribute("data-block-id") || "";
    if (directCard instanceof HTMLElement && directId !== sourceId && cards.some((item) => item.id === directId)) {
      return { card: directCard, trash: null, targetId: directId };
    }
    const horizontalMatch = cards.some(({ rect }) => clientX >= rect.left - 12 && clientX <= rect.right + 12);
    const candidates = horizontalMatch
      ? cards.filter(({ rect }) => clientY >= rect.top - 12 && clientY <= rect.bottom + 12)
      : [];
    if (!candidates.length) return { card: null, trash: null, targetId: "" };
    const nearest = candidates.reduce((best, item) => {
      const bestDistance = Math.abs(clientY - (best.rect.top + best.rect.height / 2));
      const itemDistance = Math.abs(clientY - (item.rect.top + item.rect.height / 2));
      return itemDistance < bestDistance ? item : best;
    });
    return { card: nearest.card, trash: null, targetId: nearest.id };
  };
  const clearPointerDrag = () => {
    pointerDragRef.current.cleanup?.();
    pointerDragRef.current = { blockId: "", block: null, element: null, inputType: null, pointerId: null, startX: 0, startY: 0, offsetX: 0, offsetY: 0, width: 0, height: 0, started: false, cleanup: null };
    setDraggingBlockId("");
    setDropTargetId("");
    setDropPosition("");
    setDragPreview(null);
    setTrashActive(false);
  };
  const updateDragPreview = (/** @type {import("./ui-types").NativeDragEvent} */ event, /** @type {import("./ui-types").PointerDragState} */ state) => {
    const surface = document.querySelector('[data-testid="now-focus-overlay-surface"]');
    const surfaceRect = surface?.getBoundingClientRect();
    if (!surfaceRect || !state.block) return;
    setDragPreview({
      block: state.block,
      left: event.clientX - surfaceRect.left - state.offsetX,
      top: event.clientY - surfaceRect.top - state.offsetY,
      width: state.width,
      height: state.height,
    });
  };
  const handleScheduleDragMove = (/** @type {import("./ui-types").NativeDragEvent} */ event) => {
    const state = pointerDragRef.current;
    const inputType = event.type.startsWith("pointer") ? "pointer" : "mouse";
    if (!state.blockId || state.inputType !== inputType || (inputType === "pointer" && state.pointerId !== event.pointerId)) return;
    if (inputType === "mouse" && event.buttons === 0) return;
    const distance = Math.hypot(event.clientX - state.startX, event.clientY - state.startY);
    if (!state.started && distance < 6) return;
    if (!state.started) {
      state.started = true;
      suppressCardClickRef.current = true;
      setDraggingBlockId(state.blockId);
    }
    event.preventDefault();
    event.stopPropagation();
    updateDragPreview(event, state);
    const target = findDropTarget(event.clientX, event.clientY, state.blockId);
    if (target.trash) {
      setTrashActive(true);
      setDropTargetId("");
      setDropPosition("");
      return;
    }
    setTrashActive(false);
    setDropTargetId(target.targetId && target.targetId !== state.blockId ? target.targetId : "");
    const targetRect = target.card?.getBoundingClientRect();
    const nextPosition = target.targetId && target.targetId !== state.blockId && targetRect
      ? (event.clientY < targetRect.top + (targetRect.height / 2) ? "before" : "after")
      : "";
    setDropPosition(nextPosition);
  };
  const handleScheduleDragEnd = async (/** @type {import("./ui-types").NativeDragEvent} */ event) => {
    const state = pointerDragRef.current;
    const inputType = event.type.startsWith("pointer") ? "pointer" : "mouse";
    if (!state.blockId || state.inputType !== inputType || (inputType === "pointer" && state.pointerId !== event.pointerId)) return;
    event.stopPropagation();
    const sourceId = state.blockId;
    const target = findDropTarget(event.clientX, event.clientY, sourceId);
    const targetItem = movableBlocks.find((item) => item.id === target.targetId && item.id !== sourceId);
    const rect = target.card?.getBoundingClientRect();
    const position = rect && event.clientY < rect.top + (rect.height / 2) ? "before" : "after";
    const shouldMove = state.started && Boolean(targetItem && onMoveBlock);
    const shouldDiscard = state.started && Boolean(target.trash && onDiscardBlock);
    if (state.started) suppressCardClickRef.current = true;
    if (shouldMove && targetItem) {
      if (swapTimerRef.current) window.clearTimeout(swapTimerRef.current);
      setSwapState({ sourceId, targetId: targetItem.id, direction: position });
      swapTimerRef.current = window.setTimeout(() => setSwapState(null), 460);
    }
    clearPointerDrag();
    if (shouldDiscard) await onDiscardBlock?.(sourceId);
    else if (shouldMove && targetItem) await onMoveBlock?.(sourceId, targetItem.id, position);
    window.setTimeout(() => { suppressCardClickRef.current = false; }, 0);
  };
  const handleScheduleDragStart = (/** @type {import("./ui-types").DragEvent} */ event, /** @type {import("./ui-types").UiBlock} */ item) => {
    if ((!onMoveBlock && !onDiscardBlock) || event.button !== 0 || pointerDragRef.current.blockId) return;
    const inputType = event.type.startsWith("pointer") ? "pointer" : "mouse";
    event.stopPropagation();
    event.preventDefault();
    suppressCardClickRef.current = false;
    try { if (inputType === "pointer" && typeof event.pointerId === "number") event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* pointer capture is optional */ }
    const moveEvent = inputType === "pointer" ? "pointermove" : "mousemove";
    const endEvent = inputType === "pointer" ? "pointerup" : "mouseup";
    const cancelEvent = inputType === "pointer" ? "pointercancel" : "mouseleave";
    const element = event.currentTarget instanceof Element ? event.currentTarget : null;
    const rect = element?.getBoundingClientRect();
    const move = (/** @type {import("./ui-types").NativeDragEvent} */ moveEventValue) => handleScheduleDragMove(moveEventValue);
    const end = (/** @type {import("./ui-types").NativeDragEvent} */ endEventValue) => handleScheduleDragEnd(endEventValue);
    document.addEventListener(moveEvent, move, { passive: false });
    document.addEventListener(endEvent, end, { once: true });
    document.addEventListener(cancelEvent, end, { once: true });
    pointerDragRef.current = {
      blockId: item.id,
      block: item,
      element,
      inputType,
      pointerId: inputType === "pointer" ? event.pointerId ?? null : null,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: rect ? event.clientX - rect.left : 0,
      offsetY: rect ? event.clientY - rect.top : 0,
      width: rect?.width ?? 0,
      height: rect?.height ?? 0,
      started: false,
      cleanup: () => {
        document.removeEventListener(moveEvent, move);
        document.removeEventListener(endEvent, end);
        document.removeEventListener(cancelEvent, end);
      },
    };
  };
  const handleKeyboardMove = async (/** @type {string} */ sourceId, /** @type {string} */ key) => {
    const index = movableBlocks.findIndex((item) => item.id === sourceId);
    if (index < 0) return;
    const target = movableBlocks[index + (key === "ArrowUp" ? -1 : 1)];
    if (!target || !onMoveBlock) return;
    await onMoveBlock(sourceId, target.id, key === "ArrowUp" ? "before" : "after");
  };

  const finishCollapse = () => {
    if (!collapsePendingRef.current || modalOpen) return;
    collapsePendingRef.current = false;
    void setOverlayInteractionRegion({ height: OVERLAY_COLLAPSED_HEIGHT }).catch(() => false);
  };

  const setExpandedMode = (/** @type {boolean} */ next) => {
    if (modalOpen) {
      if (!next) {
        if (archiveOpen) onCloseMemoArchive?.(); else onCloseSettings?.();
      }
      return;
    }
    if (next) {
      collapsePendingRef.current = false;
      // A delayed native reply must not hold the visual response or reopen
      // the card after a newer collapse click.
      setExpanded(true);
    } else {
      if (taskOpen) {
        setTaskOpen(false);
        setTaskResetSignal((value) => value + 1);
      }
      collapsePendingRef.current = true;
      setExpanded(false);
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        window.requestAnimationFrame(finishCollapse);
      }
    }
  };

  useLayoutEffect(() => {
    if (!expanded || modalOpen) return undefined;
    void setOverlayInteractionRegion({ height: targetExpandedHeight }).catch(() => {
      recordRuntimeEvent("overlay_region_update_error");
    });
    return undefined;
  }, [expanded, modalOpen, targetExpandedHeight]);

  useEffect(() => {
    if (!expanded || modalOpen || archiveOpen) return undefined;
    const collapse = () => setExpandedMode(false);
    const handleWindowBlur = () => collapse();
    const handleOutsidePointer = (/** @type {PointerEvent} */ event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest('[data-testid="now-focus-overlay-surface"]')) collapse();
    };
    window.addEventListener("blur", handleWindowBlur);
    document.addEventListener("pointerdown", handleOutsidePointer, true);
    return () => {
      window.removeEventListener("blur", handleWindowBlur);
      document.removeEventListener("pointerdown", handleOutsidePointer, true);
    };
  }, [expanded, modalOpen, archiveOpen, taskOpen]);

  const handlePointerDown = (/** @type {import("./ui-types").DragEvent} */ event) => {
    if (dragRef.current.point) return;
    window.getSelection?.()?.removeAllRanges();
    const target = event.target instanceof Element ? event.target : null;
    const openButton = target?.closest('[data-testid="now-focus-overlay-open"]');
    const interactive = target?.closest('[data-tauri-drag-region="false"]');
    if (event.button !== 0 || (interactive && !openButton)) return;
    const state = dragRef.current;
    const inputType = event.type.startsWith("pointer") ? "pointer" : "mouse";
    state.point = { x: event.clientX, y: event.clientY };
    state.inputType = inputType;
    event.preventDefault();
    const moveEvent = inputType === "pointer" ? "pointermove" : "mousemove";
    const endEvent = inputType === "pointer" ? "pointerup" : "mouseup";
    const cancelEvent = inputType === "pointer" ? "pointercancel" : "mouseleave";
    const cleanup = () => {
      document.removeEventListener(moveEvent, handleMove);
      document.removeEventListener(endEvent, cleanup);
      document.removeEventListener(cancelEvent, cleanup);
      state.point = null;
      state.inputType = null;
      state.cleanup = null;
    };
    const handleMove = (/** @type {MouseEvent} */ moveEvent) => {
      if (!state.point || Math.hypot(moveEvent.clientX - state.point.x, moveEvent.clientY - state.point.y) < 4) return;
      cleanup();
      state.suppressClick = true;
      // A title-button click stays a normal click. Start native dragging only
      // after movement so the dashboard action cannot be swallowed by Tauri.
      void startOverlayDrag().catch(() => { state.suppressClick = false; });
      window.setTimeout(() => { state.suppressClick = false; }, 500);
    };
    state.cleanup?.();
    state.cleanup = cleanup;
    document.addEventListener(moveEvent, handleMove, { passive: false });
    document.addEventListener(endEvent, cleanup, { once: true });
    document.addEventListener(cancelEvent, cleanup, { once: true });
    if (!openButton) {
      // Non-interactive card padding can start dragging immediately. Buttons
      // wait for the movement threshold above so ordinary clicks remain live.
      void startOverlayDrag().catch(() => { state.suppressClick = false; });
    }
  };

  const handleToggleExpanded = (/** @type {import("react").MouseEvent<HTMLButtonElement>} */ event) => {
    if (dragRef.current.suppressClick) {
      event.preventDefault();
      event.stopPropagation();
      dragRef.current.suppressClick = false;
      return;
    }
    setExpandedMode(!expanded);
  };

  const handleSurfaceTransitionEnd = (/** @type {import("react").TransitionEvent<HTMLDivElement>} */ event) => {
    if (event.target !== event.currentTarget || event.propertyName !== "height") return;
    finishCollapse();
  };

  const surfaceClassName = [styles.surface, expanded ? styles.expanded : "", hoverFade ? styles.hoverFade : "", fadeHoldActive ? styles.fadeHold : "", modalOpen ? styles.settingsMode : "", taskOpen ? styles.taskOpen : "", magnetPulse ? styles.magnetPulse : ""].filter(Boolean).join(" ");

  return (
    <aside className={styles.overlay} aria-label="Daybridge 현재 할 일" data-testid="now-focus-overlay">
      {!modalOpen && notice ? <div className={styles.overlayToast} role="status" aria-live="polite" data-testid="daybridge-toast">{notice}</div> : null}
      <div
        className={surfaceClassName}
        style={{ "--overlay-expanded-height": `${targetExpandedHeight}px` }}
        onPointerDown={handlePointerDown}
        onMouseDown={handlePointerDown}
        onTransitionEnd={handleSurfaceTransitionEnd}
        data-testid="now-focus-overlay-surface"
        data-expanded-height={targetExpandedHeight}
        aria-hidden={modalOpen ? "true" : undefined}
      >
        <section className={styles.expandedPanel} aria-label={todoListMode ? "오늘 할 일 목록" : "오늘 시간표 관리"} aria-hidden={!expanded} data-tauri-drag-region="false" data-testid="now-focus-overlay-expanded">
          {blocks.length ? (
            <ol className={styles.compactList} data-scrollable={listCanScroll ? "true" : "false"}>
              {blocks.map((item) => (
                <OverlayScheduleItem
                  key={item.id ?? `${item.startAt}-${scheduleBlockTitle(item)}`}
                  block={item}
                  reporting={pendingReportIds.includes(item.id)}
                  privateMode={privateMode}
                  onMove={onMoveBlock}
                  canDiscard={typeof onDiscardBlock === "function"}
                  onStatusChange={onReportBlock}
                  onOpenTaskPath={onOpenTaskPath}
                  onScheduleDragStart={handleScheduleDragStart}
                  onKeyboardMove={handleKeyboardMove}
                  draggingBlockId={draggingBlockId}
                  dropTargetId={dropTargetId}
                  dropPosition={dropPosition}
                  swapRole={swapState?.sourceId === item.id ? "source" : swapState?.targetId === item.id ? "target" : ""}
                  swapDirection={swapState?.targetId === item.id ? swapState.direction : ""}
                  suppressClickRef={suppressCardClickRef}
                />
              ))}
            </ol>
          ) : <span className="memo-sr-only">{todoListMode ? "오늘 할 일이 없습니다." : "오늘 배치된 일정이 없습니다."}</span>}
          <footer className={styles.expandedFooter} aria-label="시간표 도구">
            <div className={styles.manualTaskFooter}><ManualTaskForm compact iconOnly resetSignal={taskResetSignal} onOpenChange={setTaskOpen} onSubmit={onAddManualTask} /></div>
            <button type="button" className={styles.iconAction} onClick={onOpenMemoArchive} data-testid="now-focus-overlay-memo-archive" data-tauri-drag-region="false" aria-label="메모 보관함" title="메모 보관함">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 5h16v4H4zM5 9v11h14V9M9 13h6" /></svg>
            </button>
            <button type="button" className={styles.iconAction} onClick={onOpenSettings} disabled={!onOpenSettings} data-tauri-drag-region="false" data-testid="now-focus-overlay-settings" aria-label="시간표 설정">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9.8 3.7 10.4 2h3.2l.6 1.7 1.6.9 1.7-.5 2.2 2.2-.5 1.7.9 1.6 1.7.6v3.2l-1.7.6-.9 1.6.5 1.7-2.2 2.2-1.7-.5-1.6.9-.6 1.7h-3.2l-.6-1.7-1.6-.9-1.7.5-2.2-2.2.5-1.7-.9-1.6-1.7-.6v-3.2l1.7-.6.9-1.6-.5-1.7 2.2-2.2 1.7.5 1.6-.9Z" /><circle cx="12" cy="12" r="3.1" /></svg>
            </button>
          </footer>
        </section>
        {dragPreview ? (
          <div
            className={[styles.compactBlock, styles.focus, styles.dragPreview, trashActive ? styles.dragPreviewDiscard : ""].join(" ")}
            data-testid="now-focus-overlay-drag-preview"
            aria-hidden="true"
            style={{ left: `${dragPreview.left}px`, top: `${dragPreview.top}px`, width: `${dragPreview.width}px`, height: `${dragPreview.height}px` }}
          >
            <div className={styles.compactBlockTop}>
              <span className={styles.compactBlockTime}>{formatTime(dragPreview.block?.startAt ?? dragPreview.block?.start ?? dragPreview.block?.startTime)}</span>
              <span className={styles.dragPreviewHint}>{trashActive ? "놓으면 폐기" : "이동 중"}</span>
            </div>
            <OverlayTitle className={styles.compactBlockTitle}>{privateMode ? "집중 시간" : scheduleBlockTitle(dragPreview.block)}</OverlayTitle>
          </div>
        ) : null}
        <div className={styles.summary} data-testid="now-focus-overlay-summary">
          {draggingBlockId ? (
            <div
              className={[styles.trashZone, trashActive ? styles.trashActive : ""].filter(Boolean).join(" ")}
              data-testid="now-focus-overlay-trash"
              data-trash-active={trashActive ? "true" : "false"}
              aria-label={trashActive ? "놓으면 작업 폐기" : "작업을 폐기하려면 여기로 끌기"}
              data-tauri-drag-region="false"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M5 7h14M9 7V5h6v2m-8 3v7m4-7v7m4-7v7M7 7l1 13h8l1-13" />
              </svg>
              <span>{trashActive ? "놓으면 폐기" : "여기로 폐기"}</span>
            </div>
          ) : <>
        <button
          className={styles.open}
          type="button"
          onClick={handleToggleExpanded}
          data-tauri-drag-region="false"
          data-testid="now-focus-overlay-open"
          aria-label={expanded ? "시간표 접기" : "오늘 시간표 펼치기"}
          aria-expanded={expanded}
        >
          {timeLabel ? (
            <span className={styles.meta}>
              <span className={styles.time} data-testid="now-focus-overlay-time">{timeLabel}</span>
            </span>
          ) : null}
          {showIdleTitle && summaryTitle ? (
            <OverlayTitle
              data-testid="now-focus-overlay-title"
              aria-label={todoListMode ? (todoSummaryBlock ? `오늘 할 일: ${summaryTitle}` : summaryTitle) : `${workdayCountdown.label} ${workdayCountdown.time}`}
            >{summaryTitle}</OverlayTitle>
          ) : !showIdleTitle ? (
            <OverlayTitle data-testid="now-focus-overlay-title">{title}</OverlayTitle>
          ) : null}
        </button>
        <button
          className={styles.timer}
          type="button"
          onClick={handleToggleExpanded}
          data-tauri-drag-region="false"
          data-testid="now-focus-overlay-leave-time"
          aria-label={`${workdayCountdown.label} ${workdayCountdown.time}`}
          aria-expanded={expanded}
        >
          <span className={styles.timerLabel}>{workdayCountdown.label}</span>
          <strong className={styles.timerValue} data-testid="now-focus-overlay-leave-time-value">{workdayCountdown.time}</strong>
        </button>
          </>}
        </div>
      </div>
      {settingsOpen ? <OverlaySettingsModal privateMode={privateMode} hoverFade={hoverFade} fadeHoldMinutes={fadeHoldMinutes} onClose={onCloseSettings} onSubmit={onSaveSettings} onRefreshWidget={onRefreshWidget} refreshingWidget={refreshingWidget} dailyDefaults={dailyDefaults} onDailyDefaultsChange={onDailyDefaultsChange} dailyDefaultsLoading={dailyDefaultsLoading} scheduleSettings={scheduleSettings} onScheduleSettingsChange={onScheduleSettingsChange} scheduleSettingsLoading={scheduleSettingsLoading} appearance={appearance} onAppearanceChange={onAppearanceChange} storageDirectory={storageDirectory} onStorageDirectoryChange={onStorageDirectoryChange} storageDirectoryLoading={storageDirectoryLoading} notice={notice} /> : null}
    </aside>
  );
}
