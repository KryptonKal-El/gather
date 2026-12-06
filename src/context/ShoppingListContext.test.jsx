import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useShoppingList } from '../hooks/useShoppingList.js';
import { ShoppingListProvider, findMergeTarget } from './ShoppingListContext.jsx';
import {
  addHistoryEntry,
  addItem,
  createUserStoreDefault,
  fetchListCollaborators,
  fetchUserStoreDefaults,
  saveUserStoreDefaultOrder,
  subscribeHistory,
  subscribeItems,
  subscribeLists,
  subscribeSharedListRefs,
  subscribeStores,
  subscribeUserCategoryDefaults,
  updateItem,
} from '../services/database.js';

vi.mock('./AuthContext.jsx', () => ({
  useAuth: vi.fn(() => ({
    user: { id: 'user-1', email: 'user@example.com' },
    sessionVersion: 0,
  })),
}));

vi.mock('../services/database.js', () => ({
  subscribeLists: vi.fn(),
  subscribeItems: vi.fn(),
  subscribeHistory: vi.fn(),
  subscribeStores: vi.fn(),
  subscribeSharedListRefs: vi.fn(),
  subscribeList: vi.fn(),
  subscribeSharedItems: vi.fn(),
  subscribeUserCategoryDefaults: vi.fn(),
  createList: vi.fn(),
  updateList: vi.fn(),
  deleteList: vi.fn(),
  duplicateList: vi.fn(),
  addItem: vi.fn(),
  addItems: vi.fn(),
  updateItem: vi.fn(),
  removeItem: vi.fn(),
  clearCheckedItems: vi.fn(),
  resetGuestListRsvp: vi.fn(),
  addHistoryEntry: vi.fn(),
  addHistoryEntries: vi.fn(),
  createStore: vi.fn(),
  updateStore: vi.fn(),
  deleteStore: vi.fn(),
  saveStoreOrder: vi.fn(),
  fetchUserStoreDefaults: vi.fn(),
  createUserStoreDefault: vi.fn(),
  updateUserStoreDefault: vi.fn(),
  deleteUserStoreDefault: vi.fn(),
  saveUserStoreDefaultOrder: vi.fn(),
  shareList: vi.fn(),
  unshareList: vi.fn(),
  upsertUserCategoryDefault: vi.fn(),
  fetchListCollaborators: vi.fn(),
}));

vi.mock('../services/preferences.js', () => ({
  updateLastListId: vi.fn().mockResolvedValue(undefined),
  updateListOrder: vi.fn().mockResolvedValue(undefined),
  getUserPreferences: vi.fn().mockResolvedValue({ last_list_id: null }),
}));

vi.mock('../services/supabase.js', () => {
  const channel = {
    on: vi.fn(() => channel),
    subscribe: vi.fn(() => channel),
  };
  return {
    supabase: {
      channel: vi.fn(() => channel),
      removeChannel: vi.fn(),
    },
  };
});

const defaultsByType = {
  grocery: [
    {
      id: 'grocery-1',
      userId: 'user-1',
      listType: 'grocery',
      name: 'Costco',
      color: '#B5E8C8',
      sortOrder: 0,
    },
    {
      id: 'grocery-2',
      userId: 'user-1',
      listType: 'grocery',
      name: 'Target',
      color: '#A8D8EA',
      sortOrder: 1,
    },
    {
      id: 'grocery-3',
      userId: 'user-1',
      listType: 'grocery',
      name: 'Kroger',
      color: '#FFD6A5',
      sortOrder: 2,
    },
  ],
  packing: [
    {
      id: 'packing-1',
      userId: 'user-1',
      listType: 'packing',
      name: 'Travel Store',
      color: '#85BFA8',
      sortOrder: 0,
    },
    {
      id: 'packing-2',
      userId: 'user-1',
      listType: 'packing',
      name: 'Camp Store',
      color: '#F4C89E',
      sortOrder: 1,
    },
  ],
  project: [],
};

const TestConsumer = () => {
  const { state, actions } = useShoppingList();
  const groceryDefaults = state.userStoreDefaults.filter((def) => def.listType === 'grocery');
  const packingDefaults = state.userStoreDefaults.filter((def) => def.listType === 'packing');

  return (
    <div>
      <div>defaults: {state.userStoreDefaults.map((def) => `${def.listType}:${def.name}`).join(', ')}</div>
      <div>grocery defaults: {groceryDefaults.map((def) => def.name).join(', ')}</div>
      <div>packing defaults: {packingDefaults.map((def) => def.name).join(', ')}</div>
      <div>defaults count: {state.userStoreDefaults.length}</div>
      <button type="button" onClick={() => actions.createUserStoreDefault('grocery', 'Walmart', '#FDCFE8')}>
        create default
      </button>
      <button
        type="button"
        onClick={() => actions.saveUserStoreDefaultOrder(['grocery-3', 'grocery-1', 'grocery-2'].map((id, index) => ({
          ...groceryDefaults.find((def) => def.id === id),
          sortOrder: index,
        })))}
      >
        reorder grocery defaults
      </button>
    </div>
  );
};

const renderProvider = () => render(
  <ShoppingListProvider>
    <TestConsumer />
  </ShoppingListProvider>,
);

describe('ShoppingListProvider store scoping and user store defaults', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();

    subscribeLists.mockImplementation((_userId, callback) => {
      callback([
        {
          id: 'active-list',
          name: 'Groceries',
          type: 'grocery',
          ownerId: 'user-1',
          itemCount: 0,
        },
      ]);
      return vi.fn();
    });
    subscribeSharedListRefs.mockImplementation((_email, callback) => {
      callback([]);
      return vi.fn();
    });
    subscribeItems.mockImplementation((_userId, _listId, callback) => {
      callback([]);
      return vi.fn();
    });
    subscribeHistory.mockImplementation((_userId, callback) => {
      callback([]);
      return vi.fn();
    });
    subscribeStores.mockImplementation((_listId, callback) => {
      callback([]);
      return vi.fn();
    });
    subscribeUserCategoryDefaults.mockImplementation((_userId, callback) => {
      callback([]);
      return vi.fn();
    });
    fetchListCollaborators.mockResolvedValue([]);
    fetchUserStoreDefaults.mockImplementation((_userId, listType) => Promise.resolve(defaultsByType[listType] ?? []));
    createUserStoreDefault.mockResolvedValue('new-default-id');
    saveUserStoreDefaultOrder.mockResolvedValue(undefined);
  });

  it('subscribes to stores for the active list ID', async () => {
    localStorage.setItem('gather_last_list_id', 'active-list');

    renderProvider();

    await waitFor(() => {
      expect(subscribeStores).toHaveBeenCalledWith('active-list', expect.any(Function));
    });
  });

  it('appends a complete user store default after creating one', async () => {
    const user = userEvent.setup();
    renderProvider();

    await screen.findByText(/grocery:Costco/);
    await user.click(screen.getByRole('button', { name: /create default/i }));

    await waitFor(() => {
      expect(screen.getByText(/grocery:Walmart/)).toBeInTheDocument();
    });
    expect(createUserStoreDefault).toHaveBeenCalledWith('user-1', 'grocery', {
      name: 'Walmart',
      color: '#FDCFE8',
      sortOrder: 3,
    });
  });

  it('merges reordered user store defaults by list type', async () => {
    const user = userEvent.setup();
    renderProvider();

    await screen.findByText(/packing:Travel Store/);
    await user.click(screen.getByRole('button', { name: /reorder grocery defaults/i }));

    await waitFor(() => {
      expect(saveUserStoreDefaultOrder).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'grocery-3', listType: 'grocery', sortOrder: 0 }),
        expect.objectContaining({ id: 'grocery-1', listType: 'grocery', sortOrder: 1 }),
        expect.objectContaining({ id: 'grocery-2', listType: 'grocery', sortOrder: 2 }),
      ]);
    });
    expect(screen.getByText('grocery defaults: Kroger, Costco, Target')).toBeInTheDocument();
    expect(screen.getByText('packing defaults: Travel Store, Camp Store')).toBeInTheDocument();
    expect(screen.getByText('defaults count: 5')).toBeInTheDocument();
  });
});

describe('ShoppingListProvider reusing a previously used item', () => {
  const template = { name: 'Milk', category: 'dairy', storeId: null, quantity: 4, unit: 'gal', price: 3.5 };
  let result;

  const ReuseConsumer = () => {
    const { actions, activeList } = useShoppingList();
    return (
      <div>
        <div>{`items: ${activeList?.items?.length ?? 0}`}</div>
        <button
          type="button"
          onClick={async () => { result = await actions.addItem('active-list', 'milk', null, template); }}
        >
          reuse milk
        </button>
      </div>
    );
  };

  const setup = (items) => {
    localStorage.clear();
    vi.clearAllMocks();
    result = undefined;
    localStorage.setItem('gather_last_list_id', 'active-list');
    subscribeLists.mockImplementation((_userId, callback) => {
      callback([{ id: 'active-list', name: 'Groceries', type: 'grocery', ownerId: 'user-1', itemCount: items.length }]);
      return vi.fn();
    });
    subscribeSharedListRefs.mockImplementation((_email, callback) => { callback([]); return vi.fn(); });
    subscribeItems.mockImplementation((_userId, _listId, callback) => { callback(items); return vi.fn(); });
    subscribeHistory.mockImplementation((_userId, callback) => { callback([]); return vi.fn(); });
    subscribeStores.mockImplementation((_listId, callback) => { callback([]); return vi.fn(); });
    subscribeUserCategoryDefaults.mockImplementation((_userId, callback) => { callback([]); return vi.fn(); });
    fetchListCollaborators.mockResolvedValue([]);
    fetchUserStoreDefaults.mockResolvedValue([]);
    addItem.mockResolvedValue('new-item-id');
    updateItem.mockResolvedValue(undefined);
    addHistoryEntry.mockResolvedValue(undefined);
    render(<ShoppingListProvider><ReuseConsumer /></ShoppingListProvider>);
  };

  it('adds the item with quantity 1 instead of the last-used quantity, keeping other saved fields', async () => {
    const user = userEvent.setup();
    setup([]);
    await waitFor(() => expect(subscribeItems).toHaveBeenCalled());

    await user.click(screen.getByRole('button', { name: /reuse milk/i }));

    await waitFor(() => expect(result).toEqual({ merged: false, itemId: 'new-item-id', quantity: 1 }));
    expect(addItem).toHaveBeenCalledWith('user-1', 'active-list', expect.objectContaining({
      name: 'Milk', quantity: 1, unit: 'gal', price: 3.5, category: 'dairy',
    }));
    expect(addHistoryEntry).toHaveBeenCalledWith('user-1', 'active-list', 'Milk', expect.objectContaining({ quantity: 1 }));
  });

  it('bumps an item already on the list by 1, not by the last-used quantity', async () => {
    const user = userEvent.setup();
    setup([{ id: 'existing', name: 'Milk', isChecked: false, store: null, quantity: 2 }]);
    await screen.findByText('items: 1');

    await user.click(screen.getByRole('button', { name: /reuse milk/i }));

    await waitFor(() => expect(result).toEqual({ merged: true, itemId: 'existing', quantity: 3 }));
    expect(updateItem).toHaveBeenCalledWith('user-1', 'active-list', 'existing', { quantity: 3 });
    expect(addItem).not.toHaveBeenCalled();
  });
});

describe('findMergeTarget', () => {
  const items = [
    { id: 'a', name: 'Milk', isChecked: false, store: 's1' },
    { id: 'b', name: 'Eggs', isChecked: false, store: null },
    { id: 'c', name: 'milk', isChecked: true, store: 's2' }, // checked — never a target
    { id: 'd', name: 'Milk', isChecked: false, store: 's2' },
  ];

  it('matches an unchecked item by name, case-insensitively', () => {
    expect(findMergeTarget(items, 'eggs', null)?.id).toBe('b');
  });

  it('prefers a same-store match when several names match', () => {
    expect(findMergeTarget(items, 'Milk', 's2')?.id).toBe('d');
    expect(findMergeTarget(items, 'Milk', 's1')?.id).toBe('a');
  });

  it('falls back to the first unchecked match when no store matches', () => {
    expect(findMergeTarget(items, 'Milk', 's9')?.id).toBe('a');
  });

  it('never merges into a checked item, and returns null when nothing matches', () => {
    expect(findMergeTarget([items[2]], 'Milk', 's2')).toBeNull();
    expect(findMergeTarget(items, 'Bread', null)).toBeNull();
  });
});
