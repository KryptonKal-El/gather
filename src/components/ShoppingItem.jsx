import { useState, useRef, useEffect } from 'react';
import PropTypes from 'prop-types';
import { DEFAULT_CATEGORIES, getAllCategoryLabels, getAllCategoryColors, getAllCategoryKeys } from '../utils/categories.js';
import { normalizeItemUrl, getUrlHostLabel } from '../utils/itemLinks.js';
import { getTypeConfig, WISH_PRIORITIES } from '../utils/listTypes.js';
import { formatPrice, getCurrencySymbol } from '../utils/formatPrice.js';
import { useAuth } from '../context/AuthContext.jsx';
import { uploadItemImage } from '../services/imageStorage.js';
import { fetchCompletionHistory } from '../services/database.js';
import { ImagePicker } from './ImagePicker.jsx';
import { ItemClaimControls } from './ItemClaimControls.jsx';
import { ITEM_UNITS } from '../constants/units.js';
import styles from './ShoppingItem.module.css';

const RSVP_COLORS = {
  invited: '#42a5f5',
  confirmed: '#4caf50',
  declined: '#f44336',
  maybe: '#ff9800',
  not_invited: '#9e9e9e',
};

/**
 * Formats a due date string as "Mar 25" or "Mar 25, 2027" if different year.
 * @param {string} dateStr - ISO date string (e.g. "2026-03-25")
 * @returns {string} Formatted date label
 */
const formatDueDateLabel = (dateStr) => {
  const date = new Date(dateStr + 'T00:00:00');
  const currentYear = new Date().getFullYear();
  const dateYear = date.getFullYear();
  const month = date.toLocaleDateString('en-US', { month: 'short' });
  const day = date.getDate();
  if (dateYear === currentYear) {
    return `${month} ${day}`;
  }
  return `${month} ${day}, ${dateYear}`;
};

const HIGHLIGHT_DURATION_MS = 1600;

/**
 * A single shopping list item with a compact row and expandable edit panel.
 * The compact row shows image, name (with qty), store/category badges, price,
 * and a pencil icon to toggle the edit panel. The edit panel contains qty
 * stepper, price input, store/category pickers, and delete button.
 * Field visibility is determined by the list type configuration.
 */
export const ShoppingItem = ({ item, isChecked = undefined, stores = [], listType = 'grocery', listCategories = null, onToggle, onRemove, onUpdateCategory, onUpdateStore, onUpdateItem, isRestored = false, onRestoreAnimationDone = null, isHighlighted = false, onHighlightDone = null, onNavigateToSettings = null, hideStorePill = false, hideCategoryPill = false, hidePriorityPill = false, claimContext = null }) => {
  const { user } = useAuth();
  const imageSearchSettings = user?.profile?.imageSearchSettings;
  const typeConfig = getTypeConfig(listType);
  const { fields } = typeConfig;
  const isRsvpList = fields.rsvpStatus;
  const canEdit = claimContext?.canEdit ?? true;
  const isReceivedStyle = fields.priority && (isChecked ?? item.isChecked);
  const priorityInfo = fields.priority && !hidePriorityPill ? WISH_PRIORITIES.find((p) => p.key === item.priority) : null;
  const effectiveChecked = isChecked ?? item.isChecked;

  const [isCategoryPickerOpen, setIsCategoryPickerOpen] = useState(false);
  const [isStorePickerOpen, setIsStorePickerOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [priceValue, setPriceValue] = useState('');
  const [nameValue, setNameValue] = useState('');
  const [noteValue, setNoteValue] = useState('');
  const [urlValue, setUrlValue] = useState('');
  const [urlError, setUrlError] = useState(null);
  const [unitValue, setUnitValue] = useState('each');
  const [isImagePickerOpen, setIsImagePickerOpen] = useState(false);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [historyItems, setHistoryItems] = useState([]);
  const [showHistory, setShowHistory] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [customInterval, setCustomInterval] = useState(1);
  const [customFrequency, setCustomFrequency] = useState('week');
  const [customDaysOfWeek, setCustomDaysOfWeek] = useState([]);
  const categoryPickerRef = useRef(null);
  const storePickerRef = useRef(null);
  const priceInputRef = useRef(null);

  // Swipe gesture state
  const [swipeX, setSwipeX] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const touchStartRef = useRef(null);
  const swipeDirectionRef = useRef(null);

  // Restore animation state
  const [showRestoreAnimation, setShowRestoreAnimation] = useState(isRestored ?? false);

  // Row highlight: plays when the item was just added from a previously used item, or had its
  // quantity merged up from a re-add. The row may mount before or after the flag arrives, so
  // it's driven by the prop rather than by mount.
  const [showHighlight, setShowHighlight] = useState(false);
  const wrapperRef = useRef(null);

  // Mobile detection (coarse pointer = touch device)
  const [isMobile] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(pointer: coarse)').matches;
  });

  // Reduced motion preference
  const [prefersReducedMotion] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  // Clear restore animation after it plays
  useEffect(() => {
    if (!showRestoreAnimation) return;
    const timer = setTimeout(() => {
      setShowRestoreAnimation(false);
      onRestoreAnimationDone?.();
    }, 1200); // 0.2s expand + 1s green fade
    return () => clearTimeout(timer);
  }, [showRestoreAnimation, onRestoreAnimationDone]);

  // The parent passes a fresh callback each render; reading it through a ref keeps a re-render
  // mid-highlight from restarting the highlight and scrolling again.
  const onHighlightDoneRef = useRef(onHighlightDone);
  useEffect(() => {
    onHighlightDoneRef.current = onHighlightDone;
  }, [onHighlightDone]);

  // Scroll to and play the highlight when flagged, then clear it (and tell the parent to drop the flag).
  useEffect(() => {
    if (!isHighlighted) return undefined;
    setShowHighlight(true);
    wrapperRef.current?.scrollIntoView?.({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'center',
    });
    const timer = setTimeout(() => {
      setShowHighlight(false);
      onHighlightDoneRef.current?.();
    }, HIGHLIGHT_DURATION_MS);
    return () => clearTimeout(timer);
  }, [isHighlighted, prefersReducedMotion]);

  const storeMap = {};
  for (const s of stores) {
    storeMap[s.id] = s;
  }
  const assignedStore = item.store ? storeMap[item.store] : null;

  // For category data, use listCategories if provided, otherwise fall back to type-specific or defaults
  const typeCategories = typeConfig.categories;
  const allLabels = {};
  const allColors = {};
  const allKeys = [];
  if (listCategories?.length > 0) {
    for (const cat of listCategories) {
      allLabels[cat.key] = cat.name;
      allColors[cat.key] = cat.color;
      allKeys.push(cat.key);
    }
  } else if (typeCategories) {
    for (const cat of typeCategories) {
      allLabels[cat.key] = cat.name;
      allColors[cat.key] = cat.color;
      allKeys.push(cat.key);
    }
  } else {
    const fallbackCats = DEFAULT_CATEGORIES;
    Object.assign(allLabels, getAllCategoryLabels(fallbackCats));
    Object.assign(allColors, getAllCategoryColors(fallbackCats));
    allKeys.push(...getAllCategoryKeys(fallbackCats));
  }

  useEffect(() => {
    if (!isCategoryPickerOpen) return;
    const handleClick = (e) => {
      if (categoryPickerRef.current && !categoryPickerRef.current.contains(e.target)) {
        setIsCategoryPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [isCategoryPickerOpen]);

  useEffect(() => {
    if (!isStorePickerOpen) return;
    const handleClick = (e) => {
      if (storePickerRef.current && !storePickerRef.current.contains(e.target)) {
        setIsStorePickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [isStorePickerOpen]);

  const handleSelectCategory = (key) => {
    if (key !== (item.category ?? null)) {
      onUpdateCategory(item.id, key);
    }
    setIsCategoryPickerOpen(false);
  };

  const handleSelectStore = (storeId) => {
    if (storeId !== (item.store ?? null)) {
      onUpdateStore(item.id, storeId);
    }
    setIsStorePickerOpen(false);
  };

  const qty = item.quantity ?? 1;
  const price = item.price ?? null;
  const lineTotal = price !== null ? qty * price : null;

  const handleQtyChange = (delta) => {
    const next = Math.max(1, qty + delta);
    if (next !== qty) {
      onUpdateItem(item.id, { quantity: next });
    }
  };

  const commitPrice = () => {
    const parsed = parseFloat(priceValue);
    const newPrice = Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
    if (newPrice !== price) {
      onUpdateItem(item.id, { price: newPrice });
    }
  };

  const handlePriceKeyDown = (e) => {
    if (e.key === 'Enter') {
      commitPrice();
      e.target.blur();
    }
  };

  const commitName = () => {
    const trimmed = nameValue.trim();
    if (trimmed && trimmed !== item.name) {
      onUpdateItem(item.id, { name: trimmed });
    }
  };

  const commitNote = () => {
    const trimmed = noteValue.trim();
    if (trimmed !== (item.note ?? '')) {
      onUpdateItem(item.id, { note: trimmed || null });
    }
  };

  const commitUrl = () => {
    if (!fields.url) return;
    const trimmed = urlValue.trim();
    const normalized = normalizeItemUrl(trimmed);
    if (trimmed && !normalized) {
      setUrlError('Enter a web link, like example.com/item');
      return;
    }
    setUrlError(null);
    if (normalized !== (item.url ?? null)) {
      onUpdateItem(item.id, { url: normalized });
    }
    setUrlValue(normalized ?? '');
  };

  const handleUrlKeyDown = (e) => {
    if (e.key === 'Enter') {
      commitUrl();
      e.target.blur();
    }
  };

  const handlePriorityChange = (e) => {
    onUpdateItem(item.id, { priority: e.target.value || null });
  };

  const handleUnitChange = (e) => {
    const newUnit = e.target.value;
    setUnitValue(newUnit);
    onUpdateItem(item.id, { unit: newUnit });
  };

  const handleNameKeyDown = (e) => {
    if (e.key === 'Enter') {
      commitName();
      e.target.blur();
    }
  };

  const handleNoteKeyDown = (e) => {
    if (e.key === 'Enter') {
      commitNote();
      e.target.blur();
    }
  };

  const handleEditToggle = () => {
    if (isEditOpen) {
      commitName();
      commitNote();
      commitUrl();
      commitPrice();
      setIsEditOpen(false);
    } else {
      setNameValue(item.name);
      setNoteValue(item.note ?? '');
      setUrlValue(item.url ?? '');
      setUrlError(null);
      setPriceValue(price !== null ? price.toFixed(2) : '');
      setUnitValue(item.unit ?? 'each');
      // Initialize custom recurrence state from existing rule
      if (item.recurrenceRule?.type === 'custom') {
        setCustomInterval(item.recurrenceRule.interval ?? 1);
        setCustomFrequency(item.recurrenceRule.frequency ?? 'week');
        setCustomDaysOfWeek(item.recurrenceRule.daysOfWeek ?? []);
      } else {
        setCustomInterval(1);
        setCustomFrequency('week');
        setCustomDaysOfWeek([]);
      }
      setIsEditOpen(true);
    }
  };

  const imageUrl = item.imageUrl ?? null;

  const handleSelectImageUrl = (url) => {
    onUpdateItem(item.id, { imageUrl: url });
    setIsImagePickerOpen(false);
  };

  const handleUploadImage = async (file) => {
    if (!user?.id) return;
    setIsUploadingImage(true);
    setUploadError(null);
    try {
      const url = await uploadItemImage(user.id, item.id, file);
      onUpdateItem(item.id, { imageUrl: url });
      setIsImagePickerOpen(false);
    } catch (err) {
      console.error(`Failed to upload image for item ${item.id}:`, err);
      setUploadError('Upload failed. Please try again.');
    } finally {
      setIsUploadingImage(false);
    }
  };

  const handleRemoveImage = () => {
    onUpdateItem(item.id, { imageUrl: null });
    setIsImagePickerOpen(false);
  };

  const handleShowHistory = async () => {
    if (showHistory) {
      setShowHistory(false);
      return;
    }
    setHistoryLoading(true);
    try {
      const history = await fetchCompletionHistory(item.listId, item.name);
      setHistoryItems(history);
      setShowHistory(true);
    } catch (err) {
      console.error('Failed to fetch completion history:', err);
    } finally {
      setHistoryLoading(false);
    }
  };

  const currentRecurrenceType = item.recurrenceRule?.type ?? 'none';

  const handleRecurrenceTypeChange = (newType) => {
    if (newType === 'none') {
      onUpdateItem(item.id, { recurrenceRule: null });
    } else if (newType === 'custom') {
      const rule = {
        type: 'custom',
        interval: customInterval,
        frequency: customFrequency,
        daysOfWeek: (customFrequency === 'week') ? customDaysOfWeek : undefined,
      };
      onUpdateItem(item.id, { recurrenceRule: rule });
    } else {
      onUpdateItem(item.id, { recurrenceRule: { type: newType } });
    }
  };

  const handleCustomIntervalChange = (val) => {
    const newInterval = Math.max(1, parseInt(val, 10) || 1);
    setCustomInterval(newInterval);
    const rule = {
      type: 'custom',
      interval: newInterval,
      frequency: customFrequency,
      daysOfWeek: (customFrequency === 'week') ? customDaysOfWeek : undefined,
    };
    onUpdateItem(item.id, { recurrenceRule: rule });
  };

  const handleCustomFrequencyChange = (newFreq) => {
    setCustomFrequency(newFreq);
    const rule = {
      type: 'custom',
      interval: customInterval,
      frequency: newFreq,
      daysOfWeek: (newFreq === 'week') ? customDaysOfWeek : undefined,
    };
    onUpdateItem(item.id, { recurrenceRule: rule });
  };

  const handleDayOfWeekToggle = (dayIndex) => {
    const newDays = customDaysOfWeek.includes(dayIndex)
      ? customDaysOfWeek.filter((d) => d !== dayIndex)
      : [...customDaysOfWeek, dayIndex].sort((a, b) => a - b);
    setCustomDaysOfWeek(newDays);
    const rule = {
      type: 'custom',
      interval: customInterval,
      frequency: customFrequency,
      daysOfWeek: newDays,
    };
    onUpdateItem(item.id, { recurrenceRule: rule });
  };

  const handleClearDueDate = () => {
    onUpdateItem(item.id, { dueDate: null, recurrenceRule: null, reminderDaysBefore: null });
  };

  const handleReminderChange = (e) => {
    const value = e.target.value;
    if (value === '') {
      onUpdateItem(item.id, { reminderDaysBefore: null });
    } else {
      onUpdateItem(item.id, { reminderDaysBefore: parseInt(value, 10) });
    }
  };

  // Swipe gesture handlers (mobile only)
  const handleTouchStart = (e) => {
    if (!isMobile || isEditOpen) return;
    const touch = e.touches[0];
    // Ignore touches near screen edges (iOS back gesture, Android edge gestures)
    const EDGE_THRESHOLD = 20;
    if (touch.clientX <= EDGE_THRESHOLD || touch.clientX >= window.innerWidth - EDGE_THRESHOLD) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    swipeDirectionRef.current = null;
  };

  const handleTouchMove = (e) => {
    if (!touchStartRef.current) return;
    const touch = e.touches[0];
    const deltaX = touch.clientX - touchStartRef.current.x;
    const deltaY = touch.clientY - touchStartRef.current.y;

    // Direction lock: determine swipe direction on first significant movement
    if (swipeDirectionRef.current === null) {
      if (Math.abs(deltaX) < 10 && Math.abs(deltaY) < 10) return;
      if (Math.abs(deltaY) > Math.abs(deltaX)) {
        swipeDirectionRef.current = 'vertical';
        return;
      }
      swipeDirectionRef.current = 'horizontal';
    }

    if (swipeDirectionRef.current === 'vertical') return;

    // Horizontal swipe: only allow left swipe (negative deltaX)
    const clampedDeltaX = Math.min(0, deltaX);
    setSwipeX(clampedDeltaX);
    setIsSwiping(true);
    e.preventDefault();
  };

  const handleTouchEnd = () => {
    if (!isSwiping || !touchStartRef.current) {
      touchStartRef.current = null;
      swipeDirectionRef.current = null;
      return;
    }

    const SWIPE_THRESHOLD = 80;
    if (Math.abs(swipeX) >= SWIPE_THRESHOLD) {
      // Threshold met: trigger exit animation
      setIsExiting(true);
      setSwipeX(0);
      setIsSwiping(false);
    } else {
      // Reset swipe state (snap-back if threshold not met)
      setSwipeX(0);
      setIsSwiping(false);
    }
    touchStartRef.current = null;
    swipeDirectionRef.current = null;
  };

  const handleAnimationEnd = (e) => {
    // Only fire on the collapseHeight animation ending on the wrapper
    if (isExiting && e.target === e.currentTarget) {
      onRemove();
    }
  };

  // Build inline style for swipe transform
  const getSwipeStyle = () => {
    // CSS animation handles exit
    if (isExiting) return undefined;
    if (prefersReducedMotion) {
      // No translate animation for reduced motion
      return undefined;
    }
    if (isSwiping || swipeX !== 0) {
      return {
        transform: `translateX(${swipeX}px)`,
        transition: isSwiping ? 'none' : 'transform 0.2s ease-out',
      };
    }
    return undefined;
  };

  return (
    <div
      ref={wrapperRef}
      className={`${styles.itemWrapper} ${isExiting ? styles.itemExiting : ''} ${showRestoreAnimation ? styles.itemRestored : ''} ${showHighlight ? styles.itemHighlighted : ''}`}
      data-item-id={item.id}
      onAnimationEnd={handleAnimationEnd}
    >
      {/* Delete zone revealed behind item during swipe */}
      {isMobile && !isExiting && (isSwiping || swipeX !== 0) && (
        <div className={`${styles.deleteZone} ${Math.abs(swipeX) >= 80 ? styles.deleteZoneActive : ''}`}>
          <svg
            className={styles.deleteZoneIcon}
            style={{ opacity: Math.min(1, Math.abs(swipeX) / 60) }}
            width="20"
            height="20"
            viewBox="0 0 14 14"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path d="M1.75 3.5h10.5M5.25 3.5V2.33c0-.46.37-.83.83-.83h1.84c.46 0 .83.37.83.83V3.5m1.5 0v8.17c0 .46-.37.83-.83.83H4.58a.83.83 0 0 1-.83-.83V3.5h8.5Z" stroke="white" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </div>
      )}
      <div
        className={`${styles.item} ${effectiveChecked ? styles.checked : ''} ${isReceivedStyle ? styles.received : ''} ${isSwiping && !isExiting ? styles.itemSwiping : ''}`}
        onTouchStart={canEdit ? handleTouchStart : undefined}
        onTouchMove={canEdit ? handleTouchMove : undefined}
        onTouchEnd={canEdit ? handleTouchEnd : undefined}
        style={getSwipeStyle()}
      >
        {isRsvpList ? (
          <>
            <div className={styles.details}>
              <span className={styles.label}>
                <span className={styles.name}>
                  {item.name}
                  {fields.quantity && (
                    (item.unit && item.unit !== 'each')
                      ? <span className={`${styles.qty} ${showHighlight ? styles.qtyBump : ''}`}> ({qty} {item.unit})</span>
                      : qty > 1 && <span className={`${styles.qty} ${showHighlight ? styles.qtyBump : ''}`}> ({qty})</span>
                  )}
                </span>
              </span>
              <div className={styles.badges}>
                <div className={styles.rsvpPickerWrapper}>
                  <select
                    className={styles.rsvpPickerSelect}
                    value={item.rsvpStatus ?? 'not_invited'}
                    onChange={(e) => {
                      e.stopPropagation();
                      onUpdateItem(item.id, { rsvpStatus: e.target.value });
                    }}
                    onClick={(e) => e.stopPropagation()}
                    style={{ backgroundColor: RSVP_COLORS[item.rsvpStatus ?? 'not_invited'] ?? RSVP_COLORS.not_invited }}
                  >
                    <option value="invited">Invited</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="declined">Declined</option>
                    <option value="maybe">Maybe</option>
                    <option value="not_invited">Not Yet Invited</option>
                  </select>
                </div>
              </div>
            </div>
          </>
        ) : (
          <>
            {fields.image && (
              <button
                type="button"
                className={`${styles.thumbnail} ${imageUrl ? styles.thumbnailHasImage : ''} ${isUploadingImage ? styles.thumbnailLoading : ''}`}
                onClick={() => {
                  if (!canEdit) return;
                  setUploadError(null);
                  setIsImagePickerOpen(true);
                }}
                disabled={!canEdit}
                title="Set item image"
              >
                {imageUrl ? (
                  <img src={imageUrl} alt={item.name} className={styles.thumbnailImg} />
                ) : (
                  <span className={styles.thumbnailPlaceholder}>+</span>
                )}
              </button>
            )}
            <div className={styles.rowBody} onDoubleClick={canEdit ? onToggle : undefined}>
              <div className={styles.details}>
                <span className={styles.label}>
                  <span className={styles.name}>
                    {item.name}
                    {fields.quantity && (
                      (item.unit && item.unit !== 'each')
                        ? <span className={`${styles.qty} ${showHighlight ? styles.qtyBump : ''}`}> ({qty} {item.unit})</span>
                        : qty > 1 && <span className={`${styles.qty} ${showHighlight ? styles.qtyBump : ''}`}> ({qty})</span>
                    )}
                  </span>
                </span>
                {item.note && <span className={styles.note}>{item.note}</span>}
                <div className={styles.badges}>
                  {isReceivedStyle && <span className={styles.receivedBadge}>Received</span>}
                  {priorityInfo && (
                    <span className={styles.priorityBadge} style={{ backgroundColor: priorityInfo.color }}>
                      {priorityInfo.label}
                    </span>
                  )}
                  {fields.store && assignedStore && !hideStorePill && (
                    <span className={styles.storeBadgeCompact} style={{ backgroundColor: assignedStore.color }}>
                      {assignedStore.name}
                    </span>
                  )}
                  {fields.category && item.category && !hideCategoryPill && (
                    <span
                      className={styles.categoryCompact}
                      style={{ backgroundColor: allColors[item.category] ?? '#9e9e9e' }}
                    >
                      {allLabels[item.category] ?? 'Other'}
                    </span>
                  )}
                  {fields.dueDate && item.dueDate && (() => {
                    const isOverdue = !effectiveChecked &&
                      new Date(item.dueDate + 'T00:00:00') < new Date(new Date().toDateString());
                    return (
                      <span className={`${styles.dueDateLabel} ${isOverdue ? styles.overdue : ''}`}>
                        {item.recurrenceRule && <span className={styles.repeatIcon}>↻</span>}
                        Due {formatDueDateLabel(item.dueDate)}
                      </span>
                    );
                  })()}
                </div>
                {claimContext?.showClaims && !effectiveChecked && (
                  <ItemClaimControls
                    item={item}
                    claims={claimContext.claimsByItem.get(item.id) ?? []}
                    currentUserId={claimContext.currentUserId}
                    nameFor={claimContext.nameFor}
                    isGiver={claimContext.isGiver}
                    onClaim={claimContext.onClaim}
                    onUnclaim={claimContext.onUnclaim}
                  />
                )}
              </div>
              {fields.url && item.url && (
                <a
                  className={styles.linkBtn}
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  aria-label={`Open link for ${item.name} (${getUrlHostLabel(item.url)})`}
                  title={getUrlHostLabel(item.url)}
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M9 2.5h4.5V7M13.5 2.5 7 9M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </a>
              )}
              {fields.price && lineTotal !== null && (
                <span className={styles.price}>
                  {formatPrice(lineTotal)}
                </span>
              )}
            </div>
          </>
        )}
        {canEdit && (
          <button
            type="button"
            className={styles.editBtn}
            onClick={handleEditToggle}
            aria-label="Edit item"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M11.13 1.87a1.25 1.25 0 0 1 1.77 0l1.23 1.23a1.25 1.25 0 0 1 0 1.77L5.04 13.96l-3.46.77.77-3.46L11.13 1.87Z" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </button>
        )}
      </div>

      {canEdit && isEditOpen && (
        <div className={styles.editPanel}>
          <div className={styles.editRow}>
            <span className={styles.editLabel}>Name</span>
            <input
              className={styles.nameEditInput}
              type="text"
              value={nameValue}
              onChange={(e) => setNameValue(e.target.value)}
              onBlur={commitName}
              onKeyDown={handleNameKeyDown}
            />
          </div>
          <div className={styles.editRow}>
            <span className={styles.editLabel}>Note</span>
            <input
              className={styles.nameEditInput}
              type="text"
              value={noteValue}
              onChange={(e) => setNoteValue(e.target.value)}
              onBlur={commitNote}
              onKeyDown={handleNoteKeyDown}
              placeholder="Add a note"
            />
          </div>
          {fields.url && (
            <div className={styles.editRow}>
              <span className={styles.editLabel}>Link</span>
              <div className={styles.urlEdit}>
                <input
                  className={styles.nameEditInput}
                  type="url"
                  inputMode="url"
                  autoCapitalize="off"
                  autoCorrect="off"
                  value={urlValue}
                  onChange={(e) => setUrlValue(e.target.value)}
                  onBlur={commitUrl}
                  onKeyDown={handleUrlKeyDown}
                  placeholder="Paste a product link"
                  aria-invalid={urlError ? 'true' : 'false'}
                />
                {urlError && <span className={styles.fieldError}>{urlError}</span>}
              </div>
            </div>
          )}
          {fields.priority && (
            <div className={styles.editRow}>
              <span className={styles.editLabel}>Priority</span>
              <select
                className={styles.unitSelect}
                value={item.priority ?? ''}
                onChange={handlePriorityChange}
              >
                <option value="">None</option>
                {WISH_PRIORITIES.map((p) => (
                  <option key={p.key} value={p.key}>{p.label}</option>
                ))}
              </select>
            </div>
          )}
          {fields.quantity && (
            <div className={styles.editRow}>
              <span className={styles.editLabel}>{typeConfig.quantityLabel ?? 'Quantity'}</span>
              <div className={styles.qtyStepper}>
                <button
                  type="button"
                  className={styles.qtyBtn}
                  onClick={() => handleQtyChange(-1)}
                  aria-label="Decrease quantity"
                >
                  −
                </button>
                <span className={styles.qtyValue}>{qty}</span>
                <button
                  type="button"
                  className={styles.qtyBtn}
                  onClick={() => handleQtyChange(1)}
                  aria-label="Increase quantity"
                >
                  +
                </button>
              </div>
            </div>
          )}
          {fields.unit && (
            <div className={styles.editRow}>
              <span className={styles.editLabel}>Unit</span>
              <select
                className={styles.unitSelect}
                value={unitValue}
                onChange={handleUnitChange}
              >
                {ITEM_UNITS.map((u) => (
                  <option key={u.value} value={u.value}>{u.label}</option>
                ))}
              </select>
            </div>
          )}
          {fields.price && (
            <div className={styles.editRow}>
              <span className={styles.editLabel}>Price</span>
              <div className={styles.priceEdit}>
                <span className={styles.priceCurrency}>{getCurrencySymbol()}</span>
                <input
                  ref={priceInputRef}
                  className={styles.priceEditInput}
                  type="number"
                  min="0"
                  step="0.01"
                  value={priceValue}
                  onChange={(e) => setPriceValue(e.target.value)}
                  onBlur={commitPrice}
                  onKeyDown={handlePriceKeyDown}
                />
              </div>
            </div>
          )}
          {fields.store && stores.length > 0 && (
            <div className={styles.editRow}>
              <span className={styles.editLabel}>Store</span>
              <div className={styles.storeWrapper} ref={storePickerRef}>
                <button
                  type="button"
                  className={styles.storeBadge}
                  style={assignedStore ? { backgroundColor: assignedStore.color } : undefined}
                  onClick={() => setIsStorePickerOpen(!isStorePickerOpen)}
                  title="Change store"
                >
                  {assignedStore ? assignedStore.name : 'No store'}
                </button>
                {isStorePickerOpen && (
                  <div className={styles.picker}>
                    <button
                      type="button"
                      className={`${styles.pickerOption} ${!item.store ? styles.pickerActive : ''}`}
                      onClick={() => handleSelectStore(null)}
                    >
                      <span className={styles.pickerDot} style={{ backgroundColor: '#bbb' }} />
                      No store
                    </button>
                    {stores.map((store) => (
                      <button
                        key={store.id}
                        type="button"
                        className={`${styles.pickerOption} ${store.id === item.store ? styles.pickerActive : ''}`}
                        onClick={() => handleSelectStore(store.id)}
                      >
                        <span
                          className={styles.pickerDot}
                          style={{ backgroundColor: store.color }}
                        />
                        {store.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          {fields.category && (
            <div className={styles.editRow}>
              <span className={styles.editLabel}>Category</span>
              <div className={styles.categoryWrapper} ref={categoryPickerRef}>
                <button
                  type="button"
                  className={styles.category}
                  style={{ backgroundColor: item.category ? (allColors[item.category] ?? '#9e9e9e') : '#bbb' }}
                  onClick={() => setIsCategoryPickerOpen(!isCategoryPickerOpen)}
                  title="Change category"
                >
                  {item.category ? (allLabels[item.category] ?? 'Other') : 'No category'}
                </button>
                {isCategoryPickerOpen && (
                  <div className={styles.picker}>
                    <button
                      type="button"
                      className={`${styles.pickerOption} ${!item.category ? styles.pickerActive : ''}`}
                      onClick={() => handleSelectCategory(null)}
                    >
                      <span className={styles.pickerDot} style={{ backgroundColor: '#bbb' }} />
                      No category
                    </button>
                    {allKeys.map((key) => (
                      <button
                        key={key}
                        type="button"
                        className={`${styles.pickerOption} ${key === item.category ? styles.pickerActive : ''}`}
                        onClick={() => handleSelectCategory(key)}
                      >
                        <span
                          className={styles.pickerDot}
                          style={{ backgroundColor: allColors[key] ?? '#9e9e9e' }}
                        />
                        {allLabels[key] ?? key}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          {fields.rsvpStatus && (
            <div className={styles.editRow}>
              <span className={styles.editLabel}>RSVP</span>
              <select
                className={styles.rsvpSelect}
                value={item.rsvpStatus ?? 'not_invited'}
                onChange={(e) => onUpdateItem(item.id, { rsvpStatus: e.target.value })}
              >
                <option value="invited">Invited</option>
                <option value="confirmed">Confirmed</option>
                <option value="declined">Declined</option>
                <option value="maybe">Maybe</option>
                <option value="not_invited">Not Yet Invited</option>
              </select>
            </div>
          )}
          {fields.dueDate && (
            <div className={styles.editRow}>
              <span className={styles.editLabel}>Due Date</span>
              <div className={styles.dueDateRow}>
                <input
                  type="date"
                  className={styles.dueDateInput}
                  value={item.dueDate ? new Date(item.dueDate).toISOString().split('T')[0] : ''}
                  onChange={(e) => {
                    const val = e.target.value || null;
                    onUpdateItem(item.id, { dueDate: val });
                  }}
                />
                {item.dueDate && (
                  <button
                    type="button"
                    className={styles.dueDateClear}
                    onClick={handleClearDueDate}
                    aria-label="Clear due date"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
          )}
          {fields.dueDate && fields.recurrence && item.dueDate && (
            <>
              <div className={styles.editRow}>
                <span className={styles.editLabel}>Repeat</span>
                <select
                  className={styles.recurrenceSelect}
                  value={currentRecurrenceType}
                  onChange={(e) => handleRecurrenceTypeChange(e.target.value)}
                >
                  <option value="none">None</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="biweekly">Biweekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="yearly">Yearly</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
              {currentRecurrenceType === 'custom' && (
                <div className={styles.customRecurrence}>
                  <div className={styles.editRow}>
                    <span className={styles.editLabel}>Every</span>
                    <div className={styles.customRecurrenceInputs}>
                      <input
                        type="number"
                        min="1"
                        className={styles.recurrenceIntervalInput}
                        value={customInterval}
                        onChange={(e) => handleCustomIntervalChange(e.target.value)}
                      />
                      <select
                        className={styles.recurrenceFrequencySelect}
                        value={customFrequency}
                        onChange={(e) => handleCustomFrequencyChange(e.target.value)}
                      >
                        <option value="day">{customInterval === 1 ? 'day' : 'days'}</option>
                        <option value="week">{customInterval === 1 ? 'week' : 'weeks'}</option>
                        <option value="month">{customInterval === 1 ? 'month' : 'months'}</option>
                        <option value="year">{customInterval === 1 ? 'year' : 'years'}</option>
                      </select>
                    </div>
                  </div>
                  {customFrequency === 'week' && (
                    <div className={styles.editRow}>
                      <span className={styles.editLabel}>On</span>
                      <div className={styles.daysOfWeekPicker}>
                        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((label, idx) => (
                          <button
                            key={idx}
                            type="button"
                            className={`${styles.dayOfWeekBtn} ${customDaysOfWeek.includes(idx) ? styles.dayOfWeekBtnActive : ''}`}
                            onClick={() => handleDayOfWeekToggle(idx)}
                            title={['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][idx]}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
          {fields.dueDate && fields.reminder && item.dueDate && (
            <div className={styles.editRow}>
              <span className={styles.editLabel}>Reminder</span>
              <select
                className={styles.recurrenceSelect}
                value={item.reminderDaysBefore ?? ''}
                onChange={handleReminderChange}
              >
                <option value="">No reminder</option>
                <option value="0">Same day</option>
                <option value="1">1 day before</option>
                <option value="2">2 days before</option>
                <option value="3">3 days before</option>
                <option value="7">1 week before</option>
              </select>
            </div>
          )}
          {(item.recurrenceRule || item.parentItemId) && (
            <div className={styles.editRow}>
              <button
                className={styles.historyToggle}
                onClick={handleShowHistory}
                type="button"
              >
                <span className={styles.editLabel}>Completion History</span>
                <span className={styles.historyChevron}>{showHistory ? '▼' : '▶'}</span>
              </button>
            </div>
          )}
          {(item.recurrenceRule || item.parentItemId) && historyLoading && (
            <div className={styles.historyLoading}>Loading...</div>
          )}
          {(item.recurrenceRule || item.parentItemId) && showHistory && !historyLoading && (
            <div className={styles.historyList}>
              {historyItems.length === 0 ? (
                <p className={styles.historyEmpty}>No completions yet</p>
              ) : (
                historyItems.map((h) => (
                  <div key={h.id} className={styles.historyEntry}>
                    <span className={styles.historyCheck}>✓</span>
                    <span className={styles.historyDate}>
                      {h.dueDate ? new Date(h.dueDate).toLocaleDateString() : '—'}
                    </span>
                    <span className={styles.historyTime}>
                      {h.checkedAt ? new Date(h.checkedAt).toLocaleDateString() : '—'}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
          <div className={styles.editFooter}>
            <button
              type="button"
              className={styles.deleteBtn}
              onClick={onRemove}
              aria-label={`Remove ${item.name}`}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M1.75 3.5h10.5M5.25 3.5V2.33c0-.46.37-.83.83-.83h1.84c.46 0 .83.37.83.83V3.5m1.5 0v8.17c0 .46-.37.83-.83.83H4.58a.83.83 0 0 1-.83-.83V3.5h8.5Z" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
              Delete
            </button>
          </div>
        </div>
      )}

      {fields.image && isImagePickerOpen && (
        <ImagePicker
          itemName={item.name}
          currentImageUrl={imageUrl}
          onSelectUrl={handleSelectImageUrl}
          onUpload={handleUploadImage}
          onRemove={handleRemoveImage}
          onClose={() => setIsImagePickerOpen(false)}
          isUploading={isUploadingImage}
          uploadError={uploadError}
          imageSearchSettings={imageSearchSettings}
          onNavigateToSettings={onNavigateToSettings}
        />
      )}
    </div>
  );
};

ShoppingItem.propTypes = {
  item: PropTypes.shape({
    id: PropTypes.string.isRequired,
    name: PropTypes.string.isRequired,
    category: PropTypes.string.isRequired,
    isChecked: PropTypes.bool.isRequired,
    store: PropTypes.string,
    quantity: PropTypes.number,
    price: PropTypes.number,
    imageUrl: PropTypes.string,
    note: PropTypes.string,
    url: PropTypes.string,
    priority: PropTypes.string,
    unit: PropTypes.string,
    rsvpStatus: PropTypes.string,
    dueDate: PropTypes.string,
    listId: PropTypes.string,
    recurrenceRule: PropTypes.shape({
      type: PropTypes.string.isRequired,
      interval: PropTypes.number,
      frequency: PropTypes.string,
      daysOfWeek: PropTypes.arrayOf(PropTypes.number),
    }),
    parentItemId: PropTypes.string,
    reminderDaysBefore: PropTypes.number,
  }).isRequired,
  isChecked: PropTypes.bool,
  stores: PropTypes.array,
  listType: PropTypes.string,
  listCategories: PropTypes.array,
  onToggle: PropTypes.func.isRequired,
  onRemove: PropTypes.func.isRequired,
  onUpdateCategory: PropTypes.func.isRequired,
  onUpdateStore: PropTypes.func.isRequired,
  onUpdateItem: PropTypes.func.isRequired,
  isRestored: PropTypes.bool,
  onRestoreAnimationDone: PropTypes.func,
  isHighlighted: PropTypes.bool,
  onHighlightDone: PropTypes.func,
  onNavigateToSettings: PropTypes.func,
  hideStorePill: PropTypes.bool,
  hideCategoryPill: PropTypes.bool,
  hidePriorityPill: PropTypes.bool,
  claimContext: PropTypes.shape({
    canEdit: PropTypes.bool,
    isGiver: PropTypes.bool,
    showClaims: PropTypes.bool,
    claimsByItem: PropTypes.instanceOf(Map),
    currentUserId: PropTypes.string,
    nameFor: PropTypes.func,
    onClaim: PropTypes.func,
    onUnclaim: PropTypes.func,
  }),
};

