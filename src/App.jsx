import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useShoppingList } from './hooks/useShoppingList.js';
import { useRecipes } from './hooks/useRecipes.js';
import { useSortPreferences } from './hooks/useSortPreferences.js';
import { useAuth } from './context/AuthContext.jsx';
import { useTheme } from './context/ThemeContext.jsx';
import { useUndo } from './context/UndoContext.jsx';
import { useToast } from './context/ToastContext.jsx';
import { useIsMobile } from './hooks/useIsMobile.js';
import { useMobileNav } from './hooks/useMobileNav.js';
import { useListLink } from './hooks/useListLink.js';
import { usePendingToggles } from './hooks/usePendingToggles.js';
import { usePWAInstall } from './hooks/usePWAInstall.js';
import { getSuggestions } from './services/suggestions.js';
import { uploadProfileImage } from './services/imageStorage.js';
import { getEffectiveCategories } from './utils/categories.js';
import { LIST_TYPES } from './utils/listTypes.js';
import { Login } from './components/Login.jsx';
import { ListSelector } from './components/ListSelector.jsx';
import { AddItemForm } from './components/AddItemForm.jsx';
import { ShoppingList } from './components/ShoppingList.jsx';
import { Suggestions } from './components/Suggestions.jsx';
import { StoreManager } from './components/StoreManager.jsx';
import { ShareListModal } from './components/ShareListModal.jsx';
import { PWAPrompt } from './components/PWAPrompt.jsx';
import { PasskeyPrompt } from './components/PasskeyPrompt.jsx';
import { PWAInstallBanner } from './components/PWAInstallBanner.jsx';
import { BottomTabBar } from './components/BottomTabBar.jsx';
import { MobileListDetail } from './components/MobileListDetail.jsx';
import { MobileSettings } from './components/MobileSettings.jsx';
import { RecipeSelector } from './components/RecipeSelector.jsx';
import { MobileRecipeDetail } from './components/MobileRecipeDetail.jsx';
import { RecipeForm } from './components/RecipeForm.jsx';
import { AddToListModal } from './components/AddToListModal.jsx';
import { ShareCollectionModal } from './components/ShareCollectionModal.jsx';
import { OnlineRecipeSearch } from './components/OnlineRecipeSearch.jsx';
import { OnlineRecipePreview } from './components/OnlineRecipePreview.jsx';
import { SaveRecipeModal } from './components/SaveRecipeModal.jsx';
import { SortPicker } from './components/SortPicker.jsx';
import { ConfirmDialog } from './components/ConfirmDialog.jsx';
import { MealPlanView } from './components/MealPlanView.jsx';
import { useMealPlan } from './hooks/useMealPlan.js';
import { useProAccess } from './hooks/useProAccess.js';
import { ProUpgradeNotice } from './components/ProUpgradeNotice.jsx';
import { useClaimContext } from './hooks/useClaimContext.js';
import styles from './App.module.css';

const isLightColor = (hex) => {
  const match = /^#([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!match) return true;
  const value = parseInt(match[1], 16);
  const r = (value >> 16) & 0xff;
  const g = (value >> 8) & 0xff;
  const b = value & 0xff;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150;
};

/**
 * Root application component.
 * Gates content behind authentication.
 * Composes the list selector, item form, shopping list, suggestions,
 * recipe panel, store manager, and share modal.
 */
export const App = () => {
  const { theme } = useTheme();
  const { user, isLoading, signOut, refreshUser } = useAuth();
  const { state, actions, activeList } = useShoppingList();
  const claimContext = useClaimContext(activeList, user?.id ?? null, actions);
  const { state: recipeState, actions: recipeActions } = useRecipes();
  const [isSharingMealPlan, setIsSharingMealPlan] = useState(false);
  const { effectiveSortConfig, updateListSort } = useSortPreferences();
  const { pushUndo } = useUndo();
  const { showToast } = useToast();
  const [sharingListId, setSharingListId] = useState(null);
  const [sharingCollectionId, setSharingCollectionId] = useState(null);
  const [isAvatarUploading, setIsAvatarUploading] = useState(false);
  const [avatarUploadError, setAvatarUploadError] = useState(null);
  const avatarFileInputRef = useRef(null);
  const isMobile = useIsMobile();
  const {
    activeTab,
    openListId,
    openRecipeId,
    openCollectionId,
    transition,
    poppingListData,
    poppingRecipeData,
    handleTabChange,
    handleOpenList,
    handleOpenRecipe,
    handleOpenCollection,
    handleBack,
    handleRecipeBack,
    handleCollectionBack,
    dismissListDetail,
  } = useMobileNav(state.lists, recipeState.recipes);
  const { showBanner, platform, promptInstall, dismissBanner } = usePWAInstall();
  const [showRecipeForm, setShowRecipeForm] = useState(null);
  // Collection a new recipe should be filed into (from a per-collection add button).
  const [pendingCollectionId, setPendingCollectionId] = useState(null);
  const [addToListIngredients, setAddToListIngredients] = useState(null);
  const [desktopView, setDesktopView] = useState(() => {
    try {
      const stored = localStorage.getItem('gather_active_tab');
      return stored === 'recipes' || stored === 'plan' ? stored : 'lists';
    } catch {
      return 'lists';
    }
  });
  const isPlanTabOpen = isMobile ? activeTab === 'plan' : desktopView === 'plan';
  const { state: mealPlanState, actions: mealPlanActions } = useMealPlan(user?.id ?? null, user?.email ?? null, isPlanTabOpen);
  const hasProAccess = useProAccess(user?.id ?? null);
  // Persist the desktop tab to the same key the mobile nav uses, so the chosen
  // section (Lists/Recipes/Plan) is restored on the next reload.
  const handleDesktopViewChange = useCallback((view) => {
    setDesktopView(view);
    try {
      localStorage.setItem('gather_active_tab', view);
    } catch {
      // Ignore localStorage errors (e.g. private mode).
    }
  }, []);
  const [desktopRecipeFormId, setDesktopRecipeFormId] = useState(null);
  const [restoredItemIds, setRestoredItemIds] = useState(new Set());
  const [quantityBumpedItemIds, setQuantityBumpedItemIds] = useState(new Set());
  const [showOnlineSearch, setShowOnlineSearch] = useState(false);
  const [onlinePreviewRecipe, setOnlinePreviewRecipe] = useState(null);
  const [saveRecipeDetail, setSaveRecipeDetail] = useState(null);
  const [showDesktopSettings, setShowDesktopSettings] = useState(false);
  const [resetConfirmList, setResetConfirmList] = useState(null);
  const [showStoresModal, setShowStoresModal] = useState(false);
  const handleNavigateToMobileSettings = useCallback(() => {
    handleTabChange('settings');
  }, [handleTabChange]);
  const handleNavigateToDesktopSettings = useCallback(() => {
    setShowDesktopSettings(true);
  }, []);
  const handleNavigateToSettings = isMobile ? handleNavigateToMobileSettings : handleNavigateToDesktopSettings;

  // Sync openListId with the shopping list state on mobile
  useEffect(() => {
    if (isMobile && openListId) {
      actions.selectList(openListId);
    }
  }, [isMobile, openListId, actions]);

  const handleOpenLinkedList = useCallback((listId) => {
    if (isMobile) {
      handleTabChange('lists');
      handleOpenList(listId);
    } else {
      actions.selectList(listId);
    }
  }, [isMobile, handleTabChange, handleOpenList, actions]);
  useListLink(state.lists, handleOpenLinkedList);

  // If a restored open list no longer exists (deleted, or access removed), drop
  // back to the Lists browser instead of getting stuck on a missing detail.
  useEffect(() => {
    if (!isMobile || !openListId) return;
    if (state.lists.length > 0 && !state.lists.some((l) => l.id === openListId)) {
      dismissListDetail();
    }
  }, [isMobile, openListId, state.lists, dismissListDetail]);

  // US-010: Sync openCollectionId with recipe context when browser back clears collection
  useEffect(() => {
    if (!openCollectionId && recipeState.activeCollectionId && isMobile) {
      recipeActions.selectCollection(null);
    }
  }, [openCollectionId, recipeState.activeCollectionId, recipeActions, isMobile]);

  const suggestions = useMemo(
    () => getSuggestions(
      (state.history ?? []).filter((h) => h.listId === activeList?.id),
      activeList?.items ?? [],
      8,
      activeList?.type,
    ),
    [state.history, activeList],
  );

  const listCategories = useMemo(() => {
    if (!activeList) return null;
    return getEffectiveCategories(activeList, state.userCategoryDefaults);
  }, [activeList, state.userCategoryDefaults]);

  const handleCommitToggleItem = useCallback(async (listId, itemId, nextChecked) => {
    await actions.toggleItem(listId, itemId, nextChecked);
  }, [actions]);

  const { getEffectiveChecked, getPlacementChecked, handleToggle: handlePendingToggle } = usePendingToggles({
    items: activeList?.items ?? [],
    onCommitToggle: handleCommitToggleItem,
  });

  const handleAddItem = async (name, storeId = null, template = null) => {
    if (!activeList) return;
    const result = await actions.addItem(activeList.id, name, storeId, template);
    if (!result?.itemId) return;
    if (result.merged) {
      // Item was already on the list: its quantity was bumped. Highlight the row's quantity,
      // scroll it into view, and confirm with a soft toast.
      setQuantityBumpedItemIds((prev) => new Set(prev).add(result.itemId));
      showToast({ message: 'Quantity updated', variant: 'success', durationMs: 2000 });
      requestAnimationFrame(() => {
        document.querySelector(`[data-item-id="${result.itemId}"]`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    } else if (result.quantity !== 1) {
      // Fresh add (e.g. from a suggestion) carrying a non-default quantity: flash the quantity
      // so the set amount is noticed. No toast — nothing was merged.
      setQuantityBumpedItemIds((prev) => new Set(prev).add(result.itemId));
    }
  };

  const handleQuantityBumpDone = useCallback((itemId) => {
    setQuantityBumpedItemIds((prev) => {
      const next = new Set(prev);
      next.delete(itemId);
      return next;
    });
  }, []);

  const handleToggleItem = (item) => {
    const listId = item.listId ?? activeList?.id ?? null;
    if (!listId) return;
    handlePendingToggle({ ...item, listId });
  };

  const handleRemoveItem = (itemId) => {
    if (!activeList) return;
    const item = activeList.items.find((i) => i.id === itemId);
    if (item) {
      const snapshot = {
        name: item.name,
        category: item.category,
        isChecked: item.isChecked,
        store: item.store,
        quantity: item.quantity,
        price: item.price,
        imageUrl: item.imageUrl,
      };
      const listId = activeList.id;
      pushUndo({
        type: 'delete-item',
        data: { listId, item: snapshot },
        restore: async () => {
          const newId = await actions.restoreItem(listId, snapshot);
          if (newId) {
            setRestoredItemIds((prev) => new Set(prev).add(newId));
          }
        },
      });
    }
    actions.removeItem(activeList.id, itemId);
  };

  const handleRestoreAnimationDone = useCallback((itemId) => {
    setRestoredItemIds((prev) => {
      const next = new Set(prev);
      next.delete(itemId);
      return next;
    });
  }, []);

  const handleClearChecked = () => {
    if (!activeList) return;
    const checkedItems = activeList.items.filter((i) => i.isChecked);
    if (checkedItems.length > 0) {
      const snapshots = checkedItems.map((item) => ({
        name: item.name,
        category: item.category,
        isChecked: item.isChecked,
        store: item.store,
        quantity: item.quantity,
        price: item.price,
        imageUrl: item.imageUrl,
      }));
      const listId = activeList.id;
      pushUndo({
        type: 'clear-checked',
        data: { listId, items: snapshots },
        restore: async () => {
          await actions.restoreItems(listId, snapshots);
        },
      });
    }
    actions.clearChecked(activeList.id);
  };

  /** Owned collections plus shared collections the user can write to, for the recipe form's collection picker. */
  const getWritableCollections = () => [
    ...(recipeState.collections ?? []),
    ...(recipeState.sharedCollections ?? [])
      .filter((sc) => sc.permission === 'write' && sc.collection)
      .map((sc) => sc.collection),
  ];

  /** Whether the current user can edit a recipe: they own it, or it lives in a collection shared with them with write permission. */
  const canEditRecipe = (recipe) =>
    !!recipe && (
      recipe.ownerId === user?.id ||
      (recipeState.sharedCollections ?? []).some(
        (sc) => sc.collectionId === recipe.collectionId && sc.permission === 'write'
      )
    );

  const handleMoveRecipe = async (recipeId, targetCollectionId) => {
    const recipe = recipeState.allRecipes.find((r) => r.id === recipeId);
    if (recipe) {
      const fromCollectionId = recipe.collectionId ?? null;
      pushUndo({
        type: 'move-recipe',
        data: { recipeId, fromCollectionId, toCollectionId: targetCollectionId },
        restore: async () => {
          await recipeActions.moveRecipe(recipeId, fromCollectionId);
        },
      });
    }
    await recipeActions.moveRecipe(recipeId, targetCollectionId);
  };

  const handleSaveOnlineRecipe = async (collectionId) => {
    const detail = saveRecipeDetail;
    if (!detail) return;

    const descParts = [];
    if (detail.readyInMinutes) descParts.push(`Ready in ${detail.readyInMinutes} minutes`);
    if (detail.servings) descParts.push(`Serves ${detail.servings}`);
    if (detail.sourceUrl) descParts.push(`Source: ${detail.sourceUrl}`);
    const description = descParts.join(' · ');

    const newId = await recipeActions.createRecipe({
      name: detail.title,
      description,
      collectionId,
      imageUrl: detail.image ?? null,
    });

    if (!newId) throw new Error('Failed to create recipe');

    if (detail.extendedIngredients?.length > 0) {
      const ingredients = detail.extendedIngredients.map((ing, idx) => ({
        name: ing.name,
        quantity: ing.original,
        sortOrder: idx,
      }));
      await recipeActions.updateIngredients(newId, ingredients);
    }

    const steps = detail.analyzedInstructions?.[0]?.steps ?? [];
    if (steps.length > 0) {
      const stepData = steps.map((s) => ({
        instruction: s.step,
        sortOrder: s.number - 1,
      }));
      await recipeActions.updateSteps(newId, stepData);
    }

    recipeActions.selectCollection(collectionId);
    recipeActions.selectRecipe(newId);

    setOnlinePreviewRecipe(null);
    setShowOnlineSearch(false);
    setSaveRecipeDetail(null);
  };

  const [revealConfirmList, setRevealConfirmList] = useState(null);

  const handleToggleRevealClaims = (list) => {
    if (list.revealClaims) {
      actions.setRevealClaims(list.id, false);
    } else {
      setRevealConfirmList(list);
    }
  };

  const handleUnshareList = async (listId, email, role = 'editor') => {
    pushUndo({
      type: 'unshare-list',
      data: { listId, email },
      restore: async () => {
        await actions.shareList(listId, email, null, role);
      },
    });
    await actions.unshareList(listId, email);
  };

  const handleUpdateCategory = (itemId, newCategory) => {
    if (!activeList) return;
    actions.updateItem(activeList.id, itemId, { category: newCategory });
  };

  const handleUpdateStore = (itemId, newStoreId) => {
    if (!activeList) return;
    actions.updateItem(activeList.id, itemId, { store: newStoreId });
  };

  const handleUpdateItem = (itemId, updates) => {
    if (!activeList) return;
    actions.updateItem(activeList.id, itemId, updates);
  };

  const handleAvatarClick = () => {
    if (isAvatarUploading) return;
    avatarFileInputRef.current?.click();
  };

  const handleAvatarFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsAvatarUploading(true);
    setAvatarUploadError(null);
    try {
      await uploadProfileImage(user, file);
      await refreshUser();
    } catch (err) {
      console.error('Profile image upload failed:', err);
      setAvatarUploadError('Upload failed. Please try again.');
    } finally {
      setIsAvatarUploading(false);
      e.target.value = '';
    }
  };

  useEffect(() => {
    if (!avatarUploadError) return;
    const timer = setTimeout(() => setAvatarUploadError(null), 3000);
    return () => clearTimeout(timer);
  }, [avatarUploadError]);

  const handleResetItems = useCallback((list) => {
    if (!list) return;

    const isActiveGuestList = activeList?.id === list.id;
    const activeItems = isActiveGuestList ? (activeList.items ?? []) : null;

    if (activeItems) {
      const hasResettableItems = activeItems.some(
        (item) => (item.rsvpStatus ?? 'not_invited') !== 'not_invited'
      );

      if (!hasResettableItems) {
        showToast({ message: 'Already reset', variant: 'info' });
        return;
      }

      setResetConfirmList({ list, count: activeItems.length });
      return;
    }

    const count = list.itemCount ?? 0;
    if (count === 0) return;

    // Non-active lists do not have item rows loaded in App state yet, so use the
    // summary count and defer the already-reset edge-case to the active-list flow.
    setResetConfirmList({ list, count });
  }, [activeList, showToast]);

  const handleResetConfirm = useCallback(async () => {
    if (!resetConfirmList) return;

    const { list } = resetConfirmList;
    setResetConfirmList(null);

    try {
      const count = await actions.resetGuestListRsvp(list.id);

      if (count === 0) {
        showToast({ message: 'Already reset', variant: 'info' });
      } else {
        showToast({
          message: `Reset ${count} guest${count === 1 ? '' : 's'}`,
          variant: 'success',
        });
      }
    } catch (err) {
      console.error('[US-005] Reset failed:', err);
      showToast({ message: "Couldn't reset — try again", variant: 'error' });
    }
  }, [resetConfirmList, actions, showToast]);

  const handleDuplicateList = useCallback(async (listId, newName, options = {}) => {
    try {
      const result = await actions.duplicateList(listId, newName, options);
      if (!result) return null;

      const { resetCount, resetFailed } = result;

      if (resetFailed) {
        showToast({ message: 'List duplicated, but RSVP reset failed', variant: 'error' });
      } else if (resetCount > 0) {
        showToast({
          message: `${resetCount} guest${resetCount === 1 ? '' : 's'} reset`,
          variant: 'success',
        });
      } else {
        showToast({ message: 'List duplicated', variant: 'success' });
      }

      return result;
    } catch (error) {
      console.error('[App] Failed to duplicate list:', error);
      showToast({ message: "Couldn't duplicate list — try again", variant: 'error' });
      return null;
    }
  }, [actions, showToast]);

  if (isLoading) {
    return (
      <>
        <PWAInstallBanner
          showBanner={showBanner}
          platform={platform}
          onInstall={promptInstall}
          onDismiss={dismissBanner}
        />
        <div className={styles.loading}>
          <p>Loading...</p>
        </div>
      </>
    );
  }

  if (!user) {
    return (
      <>
        <PWAInstallBanner
          showBanner={showBanner}
          platform={platform}
          onInstall={promptInstall}
          onDismiss={dismissBanner}
        />
        <Login />
      </>
    );
  }

  const displayName = user.user_metadata?.full_name ?? user.profile?.display_name ?? user.email ?? 'User';
  const avatarLetter = (displayName.charAt(0).toUpperCase() || 'U');
  const photoURL = user.profile?.avatar_url ?? user.user_metadata?.avatar_url;

  const handleListSelect = (listId) => {
    if (isMobile) {
      handleOpenList(listId);
    } else {
      actions.selectList(listId);
    }
  };

  const handleSortSelect = async (config) => {
    if (!activeList) return;
    try {
      await updateListSort(activeList, config);
    } catch (err) {
      console.error('Failed to update sort config:', err);
    }
  };

  const handleViewPlannedRecipe = (recipeId) => {
    recipeActions.selectRecipe(recipeId);
    if (isMobile) {
      handleTabChange('recipes');
      handleOpenRecipe(recipeId);
    } else {
      handleDesktopViewChange('recipes');
    }
  };

  const renderMealPlan = () => (
    <MealPlanView
      state={mealPlanState}
      actions={mealPlanActions}
      userId={user.id}
      onViewRecipe={handleViewPlannedRecipe}
      onAddWeekToList={(ingredients) => setAddToListIngredients(ingredients)}
      onManageSharing={() => setIsSharingMealPlan(true)}
    />
  );

  const renderMobileContent = () => {
    if (activeTab === 'lists') {
      const showDetail = openListId && activeList;
      // Fall back to the browser whenever there's no list to show yet (e.g. a
      // restored list still loading) so we never render a blank screen.
      const showListScreen = !openListId || transition || !activeList;
      const showDetailScreen = showDetail || transition === 'popping';
      
      const detailList = activeList ?? poppingListData;

      const getListScreenClass = () => {
        if (transition === 'pushing') return `${styles.listScreen} ${styles.pushing}`;
        if (transition === 'popping') return `${styles.listScreen} ${styles.popping}`;
        if (showDetail) return `${styles.listScreen} ${styles.hidden}`;
        return styles.listScreen;
      };

      const getDetailScreenClass = () => {
        if (transition === 'pushing') return `${styles.detailScreen} ${styles.pushing}`;
        if (transition === 'popping') return `${styles.detailScreen} ${styles.popping}`;
        if (!showDetail) return `${styles.detailScreen} ${styles.hidden}`;
        return styles.detailScreen;
      };

      return (
        <div className={styles.slideContainer}>
          {showListScreen && (
            <section className={getListScreenClass()}>
              <div className={styles.mobileFullScreen}>
                <ListSelector
                  lists={state.lists}
                  activeListId={state.activeListId}
                  currentUserId={user.id}
                  onSelect={handleListSelect}
                  onCreate={actions.createList}
                  onUpdateDetails={actions.updateListDetails}
                  onDelete={actions.deleteList}
                  onDuplicate={handleDuplicateList}
                  onResetItems={handleResetItems}
                  onShareClick={(list) => setSharingListId(list.id)}
                  onToggleRevealClaims={handleToggleRevealClaims}
                  onManageStores={(list) => { handleListSelect(list.id); setShowStoresModal(true); }}
                  onNavigateToSettings={handleNavigateToSettings}
                />
              </div>
            </section>
          )}
          {showDetailScreen && detailList && (
            <section className={getDetailScreenClass()}>
               <MobileListDetail
                 list={detailList}
                 stores={state.stores}
                 history={state.history}
                 suggestions={suggestions}
                 sortConfig={activeList ? effectiveSortConfig(activeList) : null}
                 listSortConfig={activeList?.sortConfig ?? null}
                 listCategories={listCategories}
                 getEffectiveChecked={getEffectiveChecked}
                 getPlacementChecked={getPlacementChecked}
                 onBack={handleBack}
                 onAddItem={handleAddItem}
                 onToggle={handleToggleItem}
                 onRemove={handleRemoveItem}
                 onUpdateCategory={handleUpdateCategory}
                 onUpdateStore={handleUpdateStore}
                 onUpdateItem={handleUpdateItem}
                 onClearChecked={handleClearChecked}
                 onShareClick={(list) => setSharingListId(list.id)}
                  onToggleRevealClaims={handleToggleRevealClaims}
                  onManageStores={(_list) => { setShowStoresModal(true); }}
                 onDuplicate={handleDuplicateList}
                 onResetItems={handleResetItems}
                 onSortSelect={handleSortSelect}
                 restoredItemIds={restoredItemIds}
                 onRestoreAnimationDone={handleRestoreAnimationDone}
                 quantityBumpedItemIds={quantityBumpedItemIds}
                 onQuantityBumpDone={handleQuantityBumpDone}
                 onNavigateToSettings={handleNavigateToSettings}
                 claimContext={claimContext}
               />
            </section>
          )}
        </div>
      );
    }

    if (activeTab === 'recipes') {
      const handleRecipeSave = async (recipeData) => {
        if (showRecipeForm === 'create') {
          const newId = await recipeActions.createRecipe({
            name: recipeData.name,
            description: recipeData.description,
            collectionId: recipeData.collectionId,
            ingredients: recipeData.ingredients,
            steps: recipeData.steps,
          });
          if (recipeData.imageFile && newId) {
            await recipeActions.uploadImage(newId, recipeData.imageFile);
          }
        } else {
          const recipeId = showRecipeForm;
          await recipeActions.updateRecipe(recipeId, {
            name: recipeData.name,
            description: recipeData.description,
            imageUrl: recipeData.imageUrl,
          });
          await recipeActions.updateIngredients(recipeId, recipeData.ingredients);
          await recipeActions.updateSteps(recipeId, recipeData.steps);
          if (recipeData.imageFile) {
            await recipeActions.uploadImage(recipeId, recipeData.imageFile);
          }
        }
        setShowRecipeForm(null);
        setPendingCollectionId(null);
      };

      if (showRecipeForm) {
        const editRecipe =
          showRecipeForm !== 'create' ? recipeState.activeRecipe : null;
        return (
          <div className={styles.mobileFullScreen}>
            <RecipeForm
              key={showRecipeForm}
              recipe={editRecipe}
              collections={showRecipeForm === 'create' ? getWritableCollections() : undefined}
              defaultCollectionId={pendingCollectionId ?? recipeState.activeCollectionId ?? recipeState.collections?.[0]?.id}
              onSave={handleRecipeSave}
              onBack={() => { setShowRecipeForm(null); setPendingCollectionId(null); }}
            />
          </div>
        );
      }

      // Online recipe preview
      if (onlinePreviewRecipe) {
        return (
          <div className={styles.mobileFullScreen}>
            <OnlineRecipePreview
              recipe={onlinePreviewRecipe}
              onSaveAsRecipe={(detail) => setSaveRecipeDetail(detail)}
              onAddToList={(ingredients) => {
                setAddToListIngredients(ingredients);
              }}
              onBack={() => setOnlinePreviewRecipe(null)}
            />
          </div>
        );
      }

      // Online recipe search
      if (showOnlineSearch) {
        return (
          <div className={styles.mobileFullScreen}>
            <OnlineRecipeSearch
              onSelectRecipe={(recipe) => setOnlinePreviewRecipe(recipe)}
              onBack={() => setShowOnlineSearch(false)}
              hasProAccess={hasProAccess}
            />
          </div>
        );
      }

      const showDetail = openRecipeId && recipeState.activeRecipe;
      const showListScreen = !openRecipeId || transition;
      const showDetailScreen = showDetail || transition === 'popping';

      const getRecipeListScreenClass = () => {
        if (transition === 'pushing') return `${styles.listScreen} ${styles.pushing}`;
        if (transition === 'popping') return `${styles.listScreen} ${styles.popping}`;
        if (showDetail) return `${styles.listScreen} ${styles.hidden}`;
        return styles.listScreen;
      };

      const getRecipeDetailScreenClass = () => {
        if (transition === 'pushing') return `${styles.detailScreen} ${styles.pushing}`;
        if (transition === 'popping') return `${styles.detailScreen} ${styles.popping}`;
        if (!showDetail) return `${styles.detailScreen} ${styles.hidden}`;
        return styles.detailScreen;
      };

      const handleRecipeSelect = (recipeId) => {
        recipeActions.selectRecipe(recipeId);
        handleOpenRecipe(recipeId);
      };

      const handleRecipeBackNav = () => {
        handleRecipeBack();
      };

      const handleRecipeEdit = (recipeId) => {
        recipeActions.selectRecipe(recipeId);
        setShowRecipeForm(recipeId);
      };

      const handleMobileSelectCollection = (collectionId) => {
        recipeActions.selectCollection(collectionId);
        handleOpenCollection(collectionId);
      };

      const handleMobileCollectionBack = () => {
        recipeActions.selectCollection(null);
        handleCollectionBack();
      };

      const detailRecipe = recipeState.activeRecipe ?? poppingRecipeData;

      return (
        <div className={styles.slideContainer}>
          {showListScreen && (
            <section className={getRecipeListScreenClass()}>
              <div className={styles.mobileFullScreen}>
                <RecipeSelector
                  collections={recipeState.collections}
                  sharedCollections={recipeState.sharedCollections}
                  sharedRecipesByCollection={recipeState.sharedRecipesByCollection}
                  allRecipes={recipeState.allRecipes}
                  onSelect={handleRecipeSelect}
                  onCreate={(collectionId) => { setPendingCollectionId(collectionId ?? null); setShowRecipeForm('create'); }}
                  onEdit={handleRecipeEdit}
                  onDelete={recipeActions.deleteRecipe}
                  onSelectCollection={(collectionId) => recipeActions.selectCollection(collectionId)}
                  onCreateCollection={recipeActions.createCollection}
                  onUpdateCollection={recipeActions.updateCollection}
                  onDeleteCollection={recipeActions.deleteCollection}
                  onShareCollection={(collectionId) => setSharingCollectionId(collectionId)}
                  onLeaveCollection={(collectionId) => recipeActions.unshareCollection(collectionId, user.email)}
                  onMoveRecipe={handleMoveRecipe}
                  onSearchOnline={() => setShowOnlineSearch(true)}
                />
              </div>
            </section>
          )}
          {showDetailScreen && detailRecipe && (
            <section className={getRecipeDetailScreenClass()}>
              <div className={styles.mobileFullScreen}>
                <MobileRecipeDetail
                  hasProAccess={hasProAccess}
                  recipe={detailRecipe}
                  userId={user.id}
                  isOwner={detailRecipe.ownerId === user.id}
                  canEdit={canEditRecipe(detailRecipe)}
                  collectionName={recipeState.collections?.find((c) => c.id === recipeState.activeCollectionId)?.name}
                  collections={recipeState.collections}
                  activeCollectionId={recipeState.activeCollectionId}
                  onMoveRecipe={handleMoveRecipe}
                  onBack={handleRecipeBackNav}
                  onEdit={(recipeId) => {
                    recipeActions.selectRecipe(recipeId);
                    setShowRecipeForm(recipeId);
                  }}
                  onDelete={(recipeId) => {
                    recipeActions.deleteRecipe(recipeId);
                    handleRecipeBackNav();
                  }}
                  onAddToList={(selectedIngredients) => setAddToListIngredients(selectedIngredients)}
                />
              </div>
            </section>
          )}
        </div>
      );
    }

    if (activeTab === 'plan') {
      return (
        <section className={styles.mobileScreen}>
          <div className={styles.mobileHeader}>
            <h2 className={styles.mobileHeaderTitle}>Plan</h2>
          </div>
          <div className={styles.mobileScrollContent}>
            {renderMealPlan()}
          </div>
        </section>
      );
    }

    if (activeTab === 'settings') {
      return (
        <section className={styles.mobileScreen}>
          <div className={styles.mobileHeader}>
            <h2 className={styles.mobileHeaderTitle}>Settings</h2>
          </div>
          <div className={styles.mobileScrollContent}>
            <MobileSettings user={user} onSignOut={signOut} />
          </div>
        </section>
      );
    }

    return null;
  };

  const handleDesktopRecipeSave = async (recipeData) => {
    if (desktopRecipeFormId === 'create') {
      const newId = await recipeActions.createRecipe({
        name: recipeData.name,
        description: recipeData.description,
        collectionId: recipeData.collectionId,
        ingredients: recipeData.ingredients,
        steps: recipeData.steps,
      });
      if (recipeData.imageFile && newId) {
        await recipeActions.uploadImage(newId, recipeData.imageFile);
      }
    } else {
      const recipeId = desktopRecipeFormId;
      await recipeActions.updateRecipe(recipeId, {
        name: recipeData.name,
        description: recipeData.description,
        imageUrl: recipeData.imageUrl,
      });
      await recipeActions.updateIngredients(recipeId, recipeData.ingredients);
      await recipeActions.updateSteps(recipeId, recipeData.steps);
      if (recipeData.imageFile) {
        await recipeActions.uploadImage(recipeId, recipeData.imageFile);
      }
    }
    setDesktopRecipeFormId(null);
    setPendingCollectionId(null);
  };

  const renderDesktopContent = () => {
    const renderListsView = () => (
      <>
        <aside className={styles.sidebar}>
          <ListSelector
            lists={state.lists}
            activeListId={state.activeListId}
            currentUserId={user.id}
            onSelect={actions.selectList}
            onCreate={actions.createList}
            onUpdateDetails={actions.updateListDetails}
            onDelete={actions.deleteList}
            onDuplicate={handleDuplicateList}
            onResetItems={handleResetItems}
            onShareClick={(list) => setSharingListId(list.id)}
                  onToggleRevealClaims={handleToggleRevealClaims}
            onManageStores={(list) => { actions.selectList(list.id); setShowStoresModal(true); }}
            onNavigateToSettings={handleNavigateToSettings}
          />
        </aside>

        <section className={styles.content}>
          {activeList ? (
            <div
              className={styles.listCard}
              style={{
                '--list-color': activeList.color || '#1565c0',
                ...(isLightColor(activeList.color || '#1565c0') ? {} : { '--list-header-text': '#ffffff' }),
              }}
            >
              <div className={styles.listCardHeader}>
                <h2 className={styles.listTitle}>
                  {activeList.emoji && <span>{activeList.emoji} </span>}
                  {activeList.name}
                </h2>
                <SortPicker
                  currentConfig={effectiveSortConfig(activeList)}
                  hasOverride={activeList.sortConfig != null}
                  onSelect={handleSortSelect}
                  listType={activeList.type ?? 'grocery'}
                />
              </div>
              <div className={styles.listCardBody}>
                {activeList.canEdit && (
                  <AddItemForm stores={state.stores} history={state.history} listType={activeList.type} onAdd={handleAddItem} />
                )}
                <ShoppingList
                  claimContext={claimContext}
                  getEffectiveChecked={getEffectiveChecked}
                  getPlacementChecked={getPlacementChecked}
                  items={activeList.items}
                  isLoading={activeList.isLoadingItems}
                  stores={state.stores}
                  sortConfig={effectiveSortConfig(activeList)}
                  listType={activeList.type}
                  listId={activeList.id}
                  listCategories={listCategories}
                  onToggle={handleToggleItem}
                  onRemove={handleRemoveItem}
                  onUpdateCategory={handleUpdateCategory}
                  onUpdateStore={handleUpdateStore}
                  onUpdateItem={handleUpdateItem}
                  onClearChecked={handleClearChecked}
                  restoredItemIds={restoredItemIds}
                  onRestoreAnimationDone={handleRestoreAnimationDone}
                  quantityBumpedItemIds={quantityBumpedItemIds}
                  onQuantityBumpDone={handleQuantityBumpDone}
                  onNavigateToSettings={handleNavigateToSettings}
                />
                {activeList.canEdit && <Suggestions suggestions={suggestions} onAdd={handleAddItem} />}
              </div>
            </div>
          ) : (
            <div className={styles.noList}>
              <h2>Welcome to Gather Lists</h2>
              <p>Create a new list to get started.</p>
            </div>
          )}
        </section>
      </>
    );

    const renderRecipesView = () => (
      <>
        <aside className={styles.sidebar}>
          {(
            <RecipeSelector
              collections={recipeState.collections}
              sharedCollections={recipeState.sharedCollections}
              sharedRecipesByCollection={recipeState.sharedRecipesByCollection}
              allRecipes={recipeState.allRecipes}
              onSelect={(recipeId) => {
                recipeActions.selectRecipe(recipeId);
                setDesktopRecipeFormId(null);
              }}
              onCreate={(collectionId) => { setPendingCollectionId(collectionId ?? null); setDesktopRecipeFormId('create'); }}
              onEdit={(recipeId) => {
                recipeActions.selectRecipe(recipeId);
                setDesktopRecipeFormId(recipeId);
              }}
              onDelete={recipeActions.deleteRecipe}
              onSelectCollection={recipeActions.selectCollection}
              onCreateCollection={recipeActions.createCollection}
              onUpdateCollection={recipeActions.updateCollection}
              onDeleteCollection={recipeActions.deleteCollection}
              onShareCollection={(collectionId) => setSharingCollectionId(collectionId)}
              onLeaveCollection={(collectionId) => recipeActions.unshareCollection(collectionId, user.email)}
              onMoveRecipe={handleMoveRecipe}
              onSearchOnline={() => setShowOnlineSearch(true)}
            />
          )}
        </aside>

        <section className={styles.content}>
          {onlinePreviewRecipe ? (
            <div className={styles.recipeCard}>
              <OnlineRecipePreview
                recipe={onlinePreviewRecipe}
                onSaveAsRecipe={(detail) => setSaveRecipeDetail(detail)}
                onAddToList={(ingredients) => setAddToListIngredients(ingredients)}
                onBack={() => setOnlinePreviewRecipe(null)}
              />
            </div>
          ) : showOnlineSearch ? (
            <div className={styles.recipeCard}>
              <OnlineRecipeSearch
                onSelectRecipe={(recipe) => setOnlinePreviewRecipe(recipe)}
                onBack={() => setShowOnlineSearch(false)}
                hasProAccess={hasProAccess}
              />
            </div>
          ) : desktopRecipeFormId ? (
            <div className={styles.recipeCard}>
              <RecipeForm
                key={desktopRecipeFormId}
                recipe={desktopRecipeFormId !== 'create' ? recipeState.activeRecipe : null}
                collections={desktopRecipeFormId === 'create' ? getWritableCollections() : undefined}
                defaultCollectionId={pendingCollectionId ?? recipeState.activeCollectionId ?? recipeState.collections?.[0]?.id}
                onSave={handleDesktopRecipeSave}
                onBack={() => { setDesktopRecipeFormId(null); setPendingCollectionId(null); }}
              />
            </div>
          ) : recipeState.activeRecipe ? (
            <div className={styles.recipeCard}>
              <MobileRecipeDetail
                hasProAccess={hasProAccess}
                recipe={recipeState.activeRecipe}
                userId={user.id}
                isOwner={recipeState.activeRecipe.ownerId === user.id}
                canEdit={canEditRecipe(recipeState.activeRecipe)}
                collectionName={recipeState.collections?.find((c) => c.id === recipeState.activeCollectionId)?.name}
                collections={recipeState.collections}
                activeCollectionId={recipeState.activeCollectionId}
                onMoveRecipe={handleMoveRecipe}
                onBack={() => recipeActions.selectRecipe(null)}
                onEdit={(recipeId) => {
                  recipeActions.selectRecipe(recipeId);
                  setDesktopRecipeFormId(recipeId);
                }}
                onDelete={(recipeId) => {
                  recipeActions.deleteRecipe(recipeId);
                }}
                onAddToList={(selectedIngredients) => setAddToListIngredients(selectedIngredients)}
              />
            </div>
          ) : (
            <div className={styles.noList}>
              <h2>Recipes</h2>
              <p>Select a recipe or create a new one.</p>
            </div>
          )}
         </section>
       </>
     );

     return (
       <div className={styles.desktopWrapper}>
         <div className={styles.desktopTabs}>
           <button
             type="button"
             className={`${styles.desktopTab} ${desktopView === 'lists' ? styles.desktopTabActive : ''}`}
             onClick={() => handleDesktopViewChange('lists')}
           >
             Lists
           </button>
           <button
             type="button"
             className={`${styles.desktopTab} ${desktopView === 'recipes' ? styles.desktopTabActive : ''}`}
             onClick={() => handleDesktopViewChange('recipes')}
           >
             Recipes
           </button>
           <button
             type="button"
             className={`${styles.desktopTab} ${desktopView === 'plan' ? styles.desktopTabActive : ''}`}
             onClick={() => handleDesktopViewChange('plan')}
           >
             Plan
           </button>
         </div>
         <div className={styles.desktopBody}>
           {desktopView === 'lists' && renderListsView()}
           {desktopView === 'recipes' && renderRecipesView()}
           {desktopView === 'plan' && <section className={styles.content}>{renderMealPlan()}</section>}
         </div>
       </div>
     );
   };

  return (
    <div className={`${styles.app} ${!isMobile && isPlanTabOpen ? styles.appWide : ''}`}>
      <PWAInstallBanner
        showBanner={showBanner}
        platform={platform}
        onInstall={promptInstall}
        onDismiss={dismissBanner}
      />
      <header className={styles.header}>
        {!isMobile && (
          <>
            <h1 className={styles.logoGroup}>
              <img
                src={theme === 'dark' ? '/logo/active/icon-name-dark.svg' : '/logo/active/icon-name-tagline.svg'}
                alt="Gather Lists"
                className={styles.headerLogo}
              />
            </h1>
            <div className={styles.headerRight}>
              <div
                className={styles.headerAvatarWrap}
                onClick={handleAvatarClick}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleAvatarClick(); } }}
                aria-label="Change profile photo"
              >
                {isAvatarUploading ? (
                  <div className={styles.headerUploadSpinner} />
                ) : photoURL ? (
                  <img src={photoURL} alt="" className={styles.headerAvatar} />
                ) : (
                  <span className={styles.headerAvatar}>{avatarLetter}</span>
                )}
                {!isAvatarUploading && (
                  <div className={styles.headerAvatarOverlay}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
                      <circle cx="12" cy="13" r="4"/>
                    </svg>
                  </div>
                )}
              </div>
              <input
                ref={avatarFileInputRef}
                type="file"
                accept="image/*"
                className={styles.headerFileInput}
                onChange={handleAvatarFileChange}
                aria-hidden="true"
                tabIndex={-1}
              />
              {avatarUploadError && (
                <span className={styles.headerUploadError}>{avatarUploadError}</span>
              )}
              <span className={styles.userName}>
                {displayName}
              </span>
              <button
                type="button"
                className={styles.settingsBtn}
                onClick={() => setShowDesktopSettings(true)}
                aria-label="Settings"
                title="Settings"
              >
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M10 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                  <path d="M16.167 12.5a1.375 1.375 0 00.275 1.517l.05.05a1.667 1.667 0 11-2.359 2.358l-.05-.05a1.375 1.375 0 00-1.516-.275 1.375 1.375 0 00-.834 1.258v.142a1.667 1.667 0 11-3.333 0v-.075a1.375 1.375 0 00-.9-1.258 1.375 1.375 0 00-1.517.275l-.05.05a1.667 1.667 0 11-2.358-2.359l.05-.05a1.375 1.375 0 00.275-1.516 1.375 1.375 0 00-1.258-.834h-.142a1.667 1.667 0 010-3.333h.075a1.375 1.375 0 001.258-.9 1.375 1.375 0 00-.275-1.517l-.05-.05A1.667 1.667 0 115.892 3.5l.05.05a1.375 1.375 0 001.516.275h.067a1.375 1.375 0 00.833-1.258v-.142a1.667 1.667 0 013.334 0v.075a1.375 1.375 0 00.833 1.258 1.375 1.375 0 001.517-.275l.05-.05a1.667 1.667 0 112.358 2.358l-.05.05a1.375 1.375 0 00-.275 1.517v.067a1.375 1.375 0 001.258.833h.142a1.667 1.667 0 010 3.334h-.075a1.375 1.375 0 00-1.258.833z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </button>
            </div>
          </>
        )}
      </header>

      <main className={styles.main}>
        {isMobile ? renderMobileContent() : renderDesktopContent()}
      </main>

      {sharingListId && (() => {
        const listToShare = state.lists.find((l) => l.id === sharingListId);
        if (!listToShare) return null;
        const sortConfig = effectiveSortConfig(listToShare);
        return (
          <ShareListModal
            list={listToShare}
            onShare={(listId, email, role) => actions.shareList(listId, email, sortConfig, role)}
            onUnshare={handleUnshareList}
            onUpdateRole={actions.updateShareRole}
            onClose={() => setSharingListId(null)}
          />
        );
      })()}

      {addToListIngredients && (
        <AddToListModal
          ingredients={addToListIngredients}
          lists={state.lists}
          history={state.history}
          onAddItems={(listId, items) => actions.addItems(listId, items)}
          onClose={() => setAddToListIngredients(null)}
        />
      )}

      {isSharingMealPlan && mealPlanState.activePlan && (
        <ShareCollectionModal
          collection={{ id: mealPlanState.activePlan.id, name: 'Meal Plan' }}
          ownerEmail={mealPlanState.isOwner ? user.email : undefined}
          ownerLabel={mealPlanState.isOwner
            ? undefined
            : mealPlanState.collaborators.find((c) => c.user_id === mealPlanState.activePlan.ownerId)?.display_name ?? 'Plan owner'}
          description={mealPlanState.isOwner
            ? 'Everyone you add sees and edits the same weekly plan.'
            : 'Everyone on this plan sees and edits the same week.'}
          canManage={mealPlanState.isOwner}
          addBlockedNotice={mealPlanState.isLocked ? (
            <ProUpgradeNotice
              title="Sharing a meal plan is part of Gather Lists Pro"
              message="Subscribe to add people to your plan. Everyone you add can edit it too, without needing Pro themselves."
            />
          ) : null}
          onShare={mealPlanActions.share}
          onUnshare={mealPlanActions.unshare}
          getShares={mealPlanActions.getShares}
          onClose={() => setIsSharingMealPlan(false)}
        />
      )}

      {sharingCollectionId && (() => {
        const collectionToShare = recipeState.collections.find((c) => c.id === sharingCollectionId);
        if (!collectionToShare) return null;
        return (
          <ShareCollectionModal
            collection={collectionToShare}
            ownerEmail={user.email}
            onShare={recipeActions.shareCollection}
            onUnshare={recipeActions.unshareCollection}
            getShares={recipeActions.getCollectionShares}
            onClose={() => setSharingCollectionId(null)}
          />
        );
      })()}

      {saveRecipeDetail && (
        <SaveRecipeModal
          recipeDetail={saveRecipeDetail}
          collections={recipeState.collections}
          activeCollectionId={recipeState.activeCollectionId}
          onSave={handleSaveOnlineRecipe}
          onClose={() => setSaveRecipeDetail(null)}
        />
      )}

      {revealConfirmList && (
        <ConfirmDialog
          title="Reveal claims?"
          message="You'll see which gifts people have claimed and who is getting them. This spoils the surprise."
          confirmLabel="Reveal"
          cancelLabel="Cancel"
          onConfirm={() => {
            actions.setRevealClaims(revealConfirmList.id, true);
            setRevealConfirmList(null);
          }}
          onCancel={() => setRevealConfirmList(null)}
        />
      )}

      {resetConfirmList && (
        <ConfirmDialog
          title="Reset items"
          message={`Reset all ${resetConfirmList.count} guests? Reset cannot be undone — all guests will be marked Not Yet Invited.`}
          confirmLabel="Reset"
          cancelLabel="Cancel"
          destructive
          onConfirm={handleResetConfirm}
          onCancel={() => setResetConfirmList(null)}
        />
      )}

      {showStoresModal && activeList && createPortal(
        <div
          className={styles.storesBackdrop}
          onClick={(e) => { if (e.target === e.currentTarget) setShowStoresModal(false); }}
          onKeyDown={(e) => { if (e.key === 'Escape') setShowStoresModal(false); }}
          role="dialog"
          aria-modal="true"
          aria-label="Manage Stores"
        >
          <div className={styles.storesModal}>
            <div className={styles.storesModalHeader}>
              <h3 className={styles.storesModalTitle}>Manage Stores</h3>
              <button
                type="button"
                className={styles.storesModalCloseBtn}
                onClick={() => setShowStoresModal(false)}
                aria-label="Close"
              >&times;</button>
            </div>
            <StoreManager
              listId={activeList.id}
              listType={activeList.type}
              stores={state.stores}
              onAdd={actions.addStore}
              onUpdate={actions.updateStore}
              onDelete={actions.deleteStore}
              onReorder={actions.reorderStores}
              onSaveAsDefault={actions.saveStoresAsDefault}
            />
          </div>
        </div>,
        document.body,
      )}

      {showDesktopSettings && createPortal(
        <div
          className={styles.settingsBackdrop}
          onClick={(e) => { if (e.target === e.currentTarget) setShowDesktopSettings(false); }}
          onKeyDown={(e) => { if (e.key === 'Escape') setShowDesktopSettings(false); }}
          role="dialog"
          aria-modal="true"
          aria-label="Settings"
        >
          <div className={styles.settingsModal}>
            <div className={styles.settingsModalHeader}>
              <h2 className={styles.settingsModalTitle}>Settings</h2>
              <button
                type="button"
                className={styles.settingsModalCloseBtn}
                onClick={() => setShowDesktopSettings(false)}
                aria-label="Close"
              >&times;</button>
            </div>
            <div className={styles.settingsModalBody}>
              <MobileSettings user={user} onSignOut={signOut} />
            </div>
          </div>
        </div>,
        document.body,
      )}

      {isMobile && <BottomTabBar activeTab={activeTab} onTabChange={handleTabChange} />}

      <PWAPrompt />
      <PasskeyPrompt />
    </div>
  );
};
