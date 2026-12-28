import SwiftUI
import Supabase
import Realtime

/// Detail view for a single list showing items grouped by store and category.
struct ListDetailView: View {
    let list: GatherList
    let viewModel: ListViewModel
    let isOwned: Bool
    let shareSortConfig: [String]?
    
    @Environment(AuthViewModel.self) private var authViewModel
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.displayScale) private var displayScale
    @Environment(ToastController.self) private var toastController
    @Environment(NotificationService.self) private var notificationService
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    
    @State private var detailViewModel: ListDetailViewModel?
    // Owned by the view rather than taken from the environment: UIKit only offers its
    // own shake-to-undo prompt while a text field is first responder, so the list
    // presents the prompt itself (see `shakeToUndo`).
    @State private var undoManager = UndoManager()
    @State private var shareCount: Int = 0
    @State private var itemName: String = ""
    @State private var selectedStoreId: UUID?
    @FocusState private var isInputFocused: Bool
    
    @State private var collapsedStores: Set<String> = []
    @State private var isCheckedCollapsed = false
    @State private var revealTargetItemId: UUID?
    @State private var highlightedItemId: UUID?
    @State private var addedHighlightItemId: UUID?
    @State private var showClearCheckedAlert = false
    
    // Notification sheet state
    @State private var showNotificationSheet = false
    @State private var hasNotificationsEnabled = false
    
    // Context menu edit states
    @State private var editingItem: Item?
    @State private var showEditNameAlert = false
    @State private var editNameText = ""
    @State private var showEditPriceAlert = false
    @State private var editPriceText = ""
    @State private var showCustomQuantityAlert = false
    @State private var customQuantityText = ""
    
    // Image picker state
    @State private var imagePickerItem: Item?
    
    // Edit sheet state
    @State private var editSheetItem: Item?
    
    // Sort preferences
    @State private var userPreferences: UserPreferences?
    @State private var activeSortConfig: [SortLevel] = SortPipeline.systemDefault
    @State private var preferencesRealtime: RealtimeSubscriptions?
    @State private var showSortSheet = false
    
     // List options menu state
     @State private var showEditSheet = false
    @State private var showRevealClaimsAlert = false
     @State private var showShareSettingsSheet = false
     @State private var showDeleteConfirm = false
     @State private var showDuplicateSheet = false
     @State private var showResetItemsConfirm = false
     @State private var showManageStoresSheet = false
     @State private var showManageCategoriesSheet = false
    
    private var navigationTitle: String {
        if let emoji = list.emoji, emoji.containsVisualEmoji {
            return "\(emoji) \(list.name)"
        }
        return list.name
    }
    
    private var listColor: Color {
        Color(hex: list.color)
    }
    
    private var isSharedList: Bool {
        !isOwned || shareCount > 0
    }
    
    private var isItemNameEmpty: Bool {
        itemName.trimmingCharacters(in: .whitespaces).isEmpty
    }
    
    private var filteredSuggestions: [ListDetailViewModel.HistorySuggestion] {
        guard !isItemNameEmpty, let vm = detailViewModel else { return [] }
        let query = itemName.lowercased()
        return vm.historySuggestions
            .filter { $0.name.lowercased().contains(query) }
            .prefix(5)
            .map { $0 }
    }
    
    private var showSuggestions: Bool {
        isInputFocused && !filteredSuggestions.isEmpty
    }
    
    private var aiSuggestions: [ItemSuggestion] {
        SuggestionEngine.getSuggestions(
            history: detailViewModel?.historyEntries ?? [],
            currentItems: detailViewModel?.uncheckedItems ?? [],
            listType: list.type,
            listCategories: detailViewModel?.listCategories
        )
    }
    
    private var showAISuggestions: Bool {
        !(detailViewModel?.historyEntries.isEmpty ?? true) && !aiSuggestions.isEmpty
    }
    
    // `body` is split in two so each modifier chain stays within the compiler's type-check budget.
    var body: some View {
        listContentWithAlerts
         .sheet(item: $imagePickerItem) { item in
             ItemImagePickerSheet(
                 item: item,
                 userId: authViewModel.currentUser?.id ?? UUID(),
                 imageSearchSettings: authViewModel.profile?.imageSearchSettings ?? .defaultSettings,
                 onImageUrlSet: { url in
                     if let index = detailViewModel?.items.firstIndex(where: { $0.id == item.id }) {
                         detailViewModel?.items[index].imageUrl = url
                     }
                 },
                 onImageRemoved: {
                     if let index = detailViewModel?.items.firstIndex(where: { $0.id == item.id }) {
                         detailViewModel?.items[index].imageUrl = nil
                     }
                 }
             )
         }
        .sheet(item: $editSheetItem) { item in
            editItemSheet(for: item)
        }
        .sheet(isPresented: $showNotificationSheet) {
            ListNotificationSheet(list: list)
        }
        .task {
            loadCollapseState()
            viewModel.selectList(id: list.id)
            await initializeDetailViewModel()
            revealPendingItem()
            await loadShareInfo()
            await loadSortPreferences()
            await subscribeToPreferences()
            await loadNotificationStatus()
        }
        .onChange(of: notificationService.pendingItemId) { _, _ in revealPendingItem() }
        .onChange(of: detailViewModel?.items.count) { _, _ in revealPendingItem() }
        .onChange(of: collapsedStores) { _, _ in saveCollapseState() }
        .onChange(of: isCheckedCollapsed) { _, _ in saveCollapseState() }
        .onChange(of: showNotificationSheet) { _, isShowing in
            if !isShowing {
                Task {
                    await loadNotificationStatus()
                }
            }
        }
        .onChange(of: viewModel.allLists.first(where: { $0.id == list.id })?.categories) { _, newCategories in
            if let cats = newCategories {
                detailViewModel?.updateCategories(cats)
            }
        }
        .onDisappear {
            preferencesRealtime?.stop()
            preferencesRealtime = nil
        }
        .sheet(isPresented: $showEditSheet) {
            EditListSheet(list: list, viewModel: viewModel, isOwned: isOwned)
        }
        .sheet(isPresented: $showManageStoresSheet) {
            StoreBrowserView(listId: list.id)
                .environment(authViewModel)
        }
        .sheet(isPresented: $showManageCategoriesSheet) {
            CategoryEditorSheet(
                listId: list.id,
                listType: list.type,
                initialCategories: detailViewModel?.listCategories ?? list.categories ?? [],
                onSave: { updatedCategories in
                    Task {
                        await viewModel.updateList(
                            id: list.id,
                            name: nil,
                            emoji: nil,
                            color: nil,
                            type: nil,
                            categories: updatedCategories
                        )
                    }
                }
            )
            .environment(authViewModel)
        }
    }
    
    private var listContentWithAlerts: some View {
        VStack(spacing: 0) {
            if detailViewModel?.isShowingCachedData == true {
                CachedDataBanner(cachedAt: detailViewModel?.cachedAt)
            }

            if detailViewModel == nil || detailViewModel?.isLoading == true {
                loadingState
            } else if detailViewModel?.items.isEmpty ?? true {
                emptyState
            } else {
                itemListContent
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        // The add-item bar lives in the bottom safe area so the list's content
        // region ends above it. This keeps auto-scroll-to-new-item (anchor:
        // .bottom) from parking the new row underneath the input.
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 0) {
                if canEdit {
                    if showSuggestions {
                        suggestionsOverlay
                    }
                    addItemToolbar
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemGroupedBackground))
        .navigationTitle(navigationTitle)
        .navigationBarTitleDisplayMode(.inline)
        .searchable(
            text: Binding(get: { detailViewModel?.searchQuery ?? "" }, set: { detailViewModel?.searchQuery = $0 }),
            placement: .navigationBarDrawer(displayMode: .always),
            prompt: "Search items"
        )
        .modifier(ListNavigationBarStyle(color: listColor))
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if isSharedList {
                    Button {
                        showNotificationSheet = true
                    } label: {
                        Image(systemName: hasNotificationsEnabled ? "bell.fill" : "bell")
                    }
                }
                if isOwned {
                    listOptionsMenu
                } else if canEdit {
                    collaboratorOptionsMenu
                } else {
                    viewerOptionsMenu
                }
            }
        }
        .sheet(isPresented: $showSortSheet) {
            SortConfigSheet(
                activeSortConfig: $activeSortConfig,
                hasOverride: isOwned ? list.sortConfig != nil : shareSortConfig != nil,
                onConfigChange: { config in
                    await selectSortConfig(config)
                },
                listType: list.type
            )
        }
        .shakeToUndo(undoManager)
        .alert(isWishListType ? "Clear received items?" : "Clear crossed items?", isPresented: $showClearCheckedAlert) {
            Button("Cancel", role: .cancel) { }
            Button("Clear", role: .destructive) {
                Task {
                    let cleared = await detailViewModel?.clearChecked() ?? []
                    if !cleared.isEmpty {
                        registerClearCheckedUndo(for: cleared)
                    }
                }
            }
        } message: {
            Text(isWishListType ? "This will permanently delete all received items." : "This will permanently delete all crossed items.")
        }
        .alert("Edit Name", isPresented: $showEditNameAlert) {
            TextField("Item name", text: $editNameText)
            Button("Cancel", role: .cancel) { }
            Button("Save") {
                guard let item = editingItem,
                      !editNameText.trimmingCharacters(in: .whitespaces).isEmpty else { return }
                Task {
                    await detailViewModel?.updateItem(
                        item.id,
                        name: editNameText.trimmingCharacters(in: .whitespaces)
                    )
                }
            }
        }
        .alert("Set Price", isPresented: $showEditPriceAlert) {
            TextField("Price", text: $editPriceText)
                .keyboardType(.decimalPad)
            Button("Cancel", role: .cancel) { }
            Button("Save") {
                guard let item = editingItem else { return }
                if let price = Decimal(string: editPriceText) {
                    Task {
                        await detailViewModel?.updateItem(item.id, price: price)
                    }
                }
            }
        }
        .alert("Custom Quantity", isPresented: $showCustomQuantityAlert) {
            TextField("Quantity", text: $customQuantityText)
                .keyboardType(.numberPad)
            Button("Cancel", role: .cancel) { }
            Button("Save") {
                guard let item = editingItem,
                      let qty = Int(customQuantityText),
                      qty >= 1 else { return }
                Task {
                    await detailViewModel?.updateItem(item.id, quantity: qty)
                }
            }
        }
    }
    
    // MARK: - Loading State
    
    // Kept out of `body` so its modifier chain stays within the compiler's type-check budget.
    private func editItemSheet(for item: Item) -> some View {
        EditItemSheet(
            item: item,
            stores: detailViewModel?.stores ?? [],
            listCategories: detailViewModel?.listCategories ?? [],
            listType: detailViewModel?.listType ?? "grocery",
            onSave: { name, quantity, price, storeId, clearStoreId, category, unit, rsvpStatus, clearRsvpStatus, dueDate, recurrenceRule, reminderDaysBefore, note, url, priority in
                Task {
                    let clearDueDate = item.dueDate != nil && dueDate == nil
                    let clearRecurrenceRule = item.recurrenceRule != nil && recurrenceRule == nil
                    let clearReminderDaysBefore = item.reminderDaysBefore != nil && reminderDaysBefore == nil
                    let clearUrl: Bool = url == nil && item.url != nil
                    let clearPriority: Bool = priority == nil && item.priority != nil
                    await detailViewModel?.updateItem(
                        item.id,
                        name: name,
                        note: note.isEmpty ? nil : note,
                        clearNote: note.isEmpty,
                        url: url,
                        clearUrl: clearUrl,
                        priority: priority,
                        clearPriority: clearPriority,
                        category: category,
                        storeId: storeId,
                        clearStoreId: clearStoreId,
                        quantity: quantity,
                        price: price,
                        clearPrice: item.price != nil && price == nil,
                        unit: unit,
                        rsvpStatus: rsvpStatus,
                        clearRsvpStatus: clearRsvpStatus,
                        dueDate: dueDate,
                        clearDueDate: clearDueDate,
                        recurrenceRule: recurrenceRule,
                        clearRecurrenceRule: clearRecurrenceRule,
                        reminderDaysBefore: reminderDaysBefore,
                        clearReminderDaysBefore: clearReminderDaysBefore
                    )
                }
            },
            onImageTap: {
                imagePickerItem = item
            }
        )
    }

    private var loadingState: some View {
        VStack {
            ProgressView()
                .scaleEffect(1.2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    
    // MARK: - Empty State
    
    private var emptyState: some View {
        VStack(spacing: 12) {
            ListTypeIconView(typeId: list.type, size: 56)
                .opacity(0.5)
            
            Text("Your list is empty")
                .font(.quicksand(.title2))
                .fontWeight(.semibold)
            
            Text("Add items below")
                .font(.quicksand(.subheadline))
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    
    // MARK: - Item List Content
    
    private var rsvpSummary: (confirmed: Int, maybe: Int, declined: Int, invited: Int, notInvited: Int, totalHeadCount: Int)? {
        guard detailViewModel?.typeConfig.fields.rsvpStatus == true,
              let items = detailViewModel?.items else { return nil }
        var confirmed = 0, maybe = 0, declined = 0, invited = 0, notInvited = 0, totalHeadCount = 0
        for item in items {
            let status = item.rsvpStatus ?? "not_invited"
            let count = item.quantity
            switch status {
            case "confirmed": confirmed += count
            case "maybe": maybe += count
            case "declined": declined += count
            case "not_invited": notInvited += count
            default: invited += count
            }
            totalHeadCount += count
        }
        return (confirmed, maybe, declined, invited, notInvited, totalHeadCount)
    }
    
    @ViewBuilder
    private func rsvpSummaryView(_ summary: (confirmed: Int, maybe: Int, declined: Int, invited: Int, notInvited: Int, totalHeadCount: Int)) -> some View {
        VStack(spacing: 6) {
            HStack {
                rsvpStatLabel("\(summary.confirmed)", "Confirmed", Color(hex: "#4caf50"))
                Spacer()
                rsvpStatLabel("\(summary.maybe)", "Maybe", Color(hex: "#ff9800"))
                Spacer()
                rsvpStatLabel("\(summary.declined)", "Declined", Color(hex: "#f44336"))
                Spacer()
                rsvpStatLabel("\(summary.invited)", "Invited", Color(hex: "#42a5f5"))
                Spacer()
                rsvpStatLabel("\(summary.notInvited)", "Not Invited", Color(hex: "#9e9e9e"))
            }
            Text("Total Guests: \(summary.totalHeadCount)")
                .font(.quicksand(.subheadline))
                .fontWeight(.bold)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity)
    }
    
    private var wishSummary: (wanted: Int, received: Int, remainingTotal: Decimal, unclaimed: Int)? {
        guard let vm = detailViewModel, vm.typeConfig.fields.priority, !vm.items.isEmpty else { return nil }
        var wanted = 0, received = 0, unclaimed = 0
        var remainingTotal: Decimal = 0
        for item in vm.items {
            if item.isChecked {
                received += 1
            } else {
                wanted += 1
                if let price = item.price { remainingTotal += price * Decimal(item.quantity) }
                let claimed = vm.claims(for: item.id).reduce(0) { $0 + $1.quantity }
                if claimed < item.quantity { unclaimed += 1 }
            }
        }
        return (wanted, received, remainingTotal, unclaimed)
    }

    private func wishSummaryView(_ summary: (wanted: Int, received: Int, remainingTotal: Decimal, unclaimed: Int)) -> some View {
        VStack(spacing: 6) {
            HStack(spacing: 32) {
                rsvpStatLabel("\(summary.wanted)", "Wished for", .primary)
                if showsClaims {
                    rsvpStatLabel("\(summary.unclaimed)", "Unclaimed", .orange)
                }
                rsvpStatLabel("\(summary.received)", "Received", Color.brandGreen)
            }
            if summary.remainingTotal > 0 {
                Text("Still wished for: \(formatPrice(summary.remainingTotal))")
                    .font(.quicksand(.subheadline))
                    .fontWeight(.bold)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity)
    }

    private func rsvpStatLabel(_ count: String, _ label: String, _ color: Color) -> some View {
        VStack(spacing: 1) {
            Text(count)
                .font(.quicksand(.title3)).fontWeight(.bold)
                .foregroundStyle(color)
            Text(label)
                .font(.quicksand(.caption)).fontWeight(.medium)
                .foregroundStyle(color)
        }
    }
    
    private var itemListContent: some View {
        ScrollViewReader { proxy in
            List {
                if let summary = rsvpSummary {
                    rsvpSummaryView(summary)
                        .background(Color(.secondarySystemGroupedBackground))
                        .clipShape(RoundedRectangle(cornerRadius: Self.cardCornerRadius))
                        .padding(.top, Self.cardGap)
                        .listRowInsets(Self.rowInsets)
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                }
                if let summary = wishSummary {
                    wishSummaryView(summary)
                        .background(Color(.secondarySystemGroupedBackground))
                        .clipShape(RoundedRectangle(cornerRadius: Self.cardCornerRadius))
                        .padding(.top, Self.cardGap)
                        .listRowInsets(Self.rowInsets)
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                }
                
                sortedUncheckedSection
                
                if let vm = detailViewModel, hasCheckedMatches(vm), detailViewModel?.typeConfig.fields.rsvpStatus != true {
                    sortedCheckedSection
                }

                if let vm = detailViewModel, vm.isSearching, !hasAnyMatches(vm) {
                    Text("No items match “\(vm.searchQuery.trimmingCharacters(in: .whitespaces))”")
                        .font(.quicksand(.subheadline))
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 32)
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                }
                
                Color.clear.frame(height: 1).id("list-bottom")
                    .listRowSeparator(.hidden)
                    .listRowInsets(Self.rowInsets)
                    .listRowBackground(Color.clear)
            }
            .listStyle(.plain)
            .listSectionSpacing(0)
            // Leaves the last card the same breathing room below as the first has above.
            .contentMargins(.bottom, Self.sideGutter, for: .scrollContent)
            .contentMargins(.top, 0, for: .scrollContent)
            .environment(\.defaultMinListRowHeight, 0)
            .refreshable {
                await detailViewModel?.refresh()
            }
            .onChange(of: detailViewModel?.lastAddedItemId) { _, newId in
                guard let targetId = newId else { return }
                withAnimation {
                    proxy.scrollTo(targetId, anchor: .bottom)
                }
                detailViewModel?.lastAddedItemId = nil
            }
            .onChange(of: detailViewModel?.rowHighlightItemId) { _, newId in
                guard let newId else { return }
                addedHighlightItemId = newId
                detailViewModel?.rowHighlightItemId = nil
            }
            .task(id: addedHighlightItemId) { await playAddedHighlight() }
            .task(id: revealTargetItemId) {
                guard let targetId = revealTargetItemId else { return }
                // Lets a just-expanded section lay out its rows before scrolling to one.
                try? await Task.sleep(for: .milliseconds(350))
                guard !Task.isCancelled else { return }
                // Cleared only now: a tap on a list that is already open replaces this screen with a
                // fresh one, which must still find the pending item.
                notificationService.setPendingItem(nil)
                withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.35)) {
                    proxy.scrollTo(targetId, anchor: .center)
                    highlightedItemId = targetId
                }
                try? await Task.sleep(for: .seconds(3))
                guard !Task.isCancelled else { return }
                withAnimation(.easeOut(duration: 0.6)) { highlightedItemId = nil }
                revealTargetItemId = nil
            }
            .onChange(of: detailViewModel?.quantityBumpedItemId) { _, newId in
                // Fires when a quantity highlight starts (id set), not when it clears (nil).
                if newId != nil, detailViewModel?.quantityBumpShowsToast == true {
                    toastController.show("Quantity updated", variant: .success)
                }
            }
        }
    }
    
    private func isEmpty(_ result: SortPipeline.PipelineResult) -> Bool {
        (result.items ?? []).isEmpty && result.groups.isEmpty && result.ungrouped.isEmpty
    }

    private func hasCheckedMatches(_ vm: ListDetailViewModel) -> Bool {
        vm.isSearching ? !isEmpty(vm.checkedPipelineResult(for: activeSortConfig)) : !vm.checkedItems.isEmpty
    }

    private func hasAnyMatches(_ vm: ListDetailViewModel) -> Bool {
        !isEmpty(vm.pipelineResult(for: activeSortConfig)) || !isEmpty(vm.checkedPipelineResult(for: activeSortConfig))
    }

    private static let cardCornerRadius: CGFloat = 16
    private static let sideGutter: CGFloat = 16
    /// Rows carry the same side gutter as the headers pad themselves with. Content
    /// margins on the list were not applied on the trailing edge of the iPhone Duo,
    /// where the tab bar sits beside the content.
    private static let rowInsets = EdgeInsets(top: 0, leading: sideGutter, bottom: 0, trailing: sideGutter)
    /// Space above every card, added by its header; the list's own section spacing is turned off.
    private static let cardGap: CGFloat = 16

    /// The outline of one piece of a group's card: its header rounds the top
    /// corners and its last row the bottom ones, so the group reads as one card.
    private static func cardShape(top: Bool, bottom: Bool) -> UnevenRoundedRectangle {
        UnevenRoundedRectangle(
            topLeadingRadius: top ? cardCornerRadius : 0,
            bottomLeadingRadius: bottom ? cardCornerRadius : 0,
            bottomTrailingRadius: bottom ? cardCornerRadius : 0,
            topTrailingRadius: top ? cardCornerRadius : 0
        )
    }

    // MARK: - Sorted Unchecked Section
    
    @ViewBuilder
    private var sortedUncheckedSection: some View {
        if let vm = detailViewModel {
            let result = vm.pipelineResult(for: activeSortConfig)
            
            if let flatItems = result.items {
                flatItemsSection(items: flatItems)
            } else {
                pipelineGroupsView(groups: result.groups, level: 1)
                
                if !result.ungrouped.isEmpty {
                    flatItemsSection(items: result.ungrouped)
                }
            }
        }
    }
    
    // MARK: - Pipeline Groups View
    
    /// `endsCard` is true when these groups are the last thing in their level-1 card,
    /// so the final row of the final group rounds the card's bottom corners.
    private func pipelineGroupsView(groups: [SortPipeline.SortGroup], level: Int, endsCard: Bool = false) -> AnyView {
        AnyView(ForEach(Array(groups.enumerated()), id: \.element.key) { groupIndex, group in
            let isLastGroup = groupIndex == groups.count - 1
            if level == 1 {
                Section {
                    let groupKey = group.key
                    // A search looks inside collapsed groups too.
                    let isCollapsed = collapsedStores.contains(groupKey) && detailViewModel?.isSearching != true
                    if !isCollapsed {
                        if let subGroups = group.subGroups {
                            pipelineGroupsView(groups: subGroups, level: level + 1, endsCard: true)
                        } else if let items = group.items {
                            ForEach(Array(items.enumerated()), id: \.element.id) { idx, item in
                                itemRow(
                                    item: item,
                                    isChecked: false,
                                    showSeparator: idx < items.count - 1,
                                    roundsBottom: idx == items.count - 1
                                )
                                    .id(item.id)
                                    .swipeActions(edge: .trailing, allowsFullSwipe: true) {
 if canEdit {
                                        Button(role: .destructive) {
                                            Task {
                                                if await detailViewModel?.deleteItem(item) != nil {
                                                    registerDeleteUndo(for: item)
                                                }
                                            }
                                        } label: {
                                            Label("Delete", systemImage: "trash")
                                        }
                                        .tint(.red)
                                    }
}
                                    .listRowInsets(Self.rowInsets)
                                    .listRowSeparator(.hidden)
                                    .listRowBackground(Color.clear)
                            }
                        }
                    }
                } header: {
                    level1Header(group: group)
                }
            } else {
                let barColor = group.color ?? "#9e9e9e"
                let itemCount = (group.items?.count ?? 0) + (group.subGroups?.flatMap { $0.items ?? [] }.count ?? 0)

                // The fill sits on the content, not the row: a row background ignores the side gutter.
                categoryHeader(label: group.label, color: barColor, itemCount: itemCount)
                    .background(Color(.secondarySystemGroupedBackground))
                    .listRowInsets(Self.rowInsets)
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)

                if let subGroups = group.subGroups {
                    pipelineGroupsView(groups: subGroups, level: level + 1, endsCard: endsCard && isLastGroup)
                } else if let items = group.items {
                    ForEach(Array(items.enumerated()), id: \.element.id) { idx, item in
                        itemRow(
                            item: item,
                            isChecked: false,
                            showSeparator: idx < items.count - 1,
                            leadingBar: barColor,
                            roundsBottom: endsCard && isLastGroup && idx == items.count - 1
                        )
                        .id(item.id)
                        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
 if canEdit {
                            Button(role: .destructive) {
                                Task {
                                    if await detailViewModel?.deleteItem(item) != nil {
                                        registerDeleteUndo(for: item)
                                    }
                                }
                            } label: {
                                Label("Delete", systemImage: "trash")
                            }
                            .tint(.red)
                        }
}
                        .listRowInsets(Self.rowInsets)
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                    }
                }
            }
        })
    }
    
    // MARK: - Level 1 Header
    
    /// Briefly tints the row of an item just added from a previously used item or merged into,
    /// then fades it out.
    private func playAddedHighlight() async {
        guard let targetId = addedHighlightItemId else { return }
        withAnimation(reduceMotion ? nil : .easeIn(duration: 0.2)) { highlightedItemId = targetId }
        try? await Task.sleep(for: .seconds(1.5))
        guard !Task.isCancelled else { return }
        withAnimation(.easeOut(duration: 0.6)) { highlightedItemId = nil }
        addedHighlightItemId = nil
    }

    // Persists collapse/expand state per list so it's remembered across visits.
    /// Picks up the item a tapped notification points at once it is loaded in this list:
    /// expands whatever section hides it, then hands it to the list to scroll and highlight.
    private func revealPendingItem() {
        guard let itemId = notificationService.pendingItemId,
              let vm = detailViewModel,
              revealTargetItemId != itemId,
              let item = vm.items.first(where: { $0.id == itemId }) else { return }

        let showsCheckedSection = vm.typeConfig.fields.rsvpStatus != true
        if vm.effectiveIsChecked(for: item), showsCheckedSection {
            isCheckedCollapsed = false
        } else if let groupKey = vm.pipelineResult(for: activeSortConfig).groups
            .first(where: { collectAllItems(from: [$0]).contains { $0.id == itemId } })?.key {
            collapsedStores.remove(groupKey)
        }
        revealTargetItemId = itemId
    }

    private var collapseStateKey: String { "collapsedStores.\(list.id.uuidString)" }
    private var checkedCollapseStateKey: String { "checkedCollapsed.\(list.id.uuidString)" }

    private func loadCollapseState() {
        let defaults = UserDefaults.standard
        if let saved = defaults.array(forKey: collapseStateKey) as? [String] {
            collapsedStores = Set(saved)
        }
        isCheckedCollapsed = defaults.bool(forKey: checkedCollapseStateKey)
    }

    private func saveCollapseState() {
        let defaults = UserDefaults.standard
        defaults.set(Array(collapsedStores), forKey: collapseStateKey)
        defaults.set(isCheckedCollapsed, forKey: checkedCollapseStateKey)
    }

    @ViewBuilder
    private func level1Header(group: SortPipeline.SortGroup) -> some View {
        let groupKey = group.key
        let isCollapsed = collapsedStores.contains(groupKey) && detailViewModel?.isSearching != true
        let itemCount = group.type == .rsvp ? countHeadCount(in: group) : countItems(in: group)
        let total = totalPrice(in: group)
        
        Button {
            withAnimation(.easeInOut(duration: 0.2)) {
                if isCollapsed {
                    collapsedStores.remove(groupKey)
                } else {
                    collapsedStores.insert(groupKey)
                }
            }
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "chevron.right")
                    .font(.quicksand(size: 12, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .rotationEffect(.degrees(isCollapsed ? 0 : 90))
                
                Circle()
                    .fill(Color(hex: group.color ?? "#9e9e9e"))
                    .frame(width: 10, height: 10)
                
                Text(group.label)
                    .font(.quicksand(.headline))
                    .foregroundStyle(.primary)
                
                Text("(\(itemCount))")
                    .font(.quicksand(.subheadline))
                    .foregroundStyle(.secondary)
                
                Spacer()
                
                if total > Decimal.zero {
                    Text(formatPrice(total))
                        .font(.quicksand(.subheadline))
                        .fontWeight(.medium)
                        .foregroundStyle(Color(hex: "#3D7A63"))
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(.secondarySystemGroupedBackground))
            .overlay(alignment: .bottom) {
                if !isCollapsed {
                    Rectangle()
                        .fill(Color(.separator))
                        .frame(height: 1 / displayScale)
                }
            }
            .clipShape(Self.cardShape(top: true, bottom: isCollapsed))
            // Section headers ignore the list's content margins, so the header
            // adds its own gutter; the opaque band hides rows passing under it.
            .padding(.horizontal, Self.sideGutter)
            .padding(.top, Self.cardGap)
            .background(Color(.systemGroupedBackground))
            .contentShape(Rectangle())
            // Pinned headers slide under the nav bar and inherit its forced-dark
            // toolbarColorScheme; keep them on the screen's actual scheme. This must
            // sit inside the label: iOS 27 ignores it when applied to the Button.
            .environment(\.colorScheme, colorScheme)
        }
        .buttonStyle(.plain)
        .textCase(nil)
        .listRowInsets(EdgeInsets())
    }
    
    // MARK: - Group Helpers
    
    private func countItems(in group: SortPipeline.SortGroup) -> Int {
        if let items = group.items {
            return items.count
        }
        if let subGroups = group.subGroups {
            return subGroups.reduce(0) { $0 + countItems(in: $1) }
        }
        return 0
    }
    
    private func countHeadCount(in group: SortPipeline.SortGroup) -> Int {
        if let items = group.items {
            return items.reduce(0) { $0 + $1.quantity }
        }
        if let subGroups = group.subGroups {
            return subGroups.reduce(0) { $0 + countHeadCount(in: $1) }
        }
        return 0
    }
    
    private func totalPrice(in group: SortPipeline.SortGroup) -> Decimal {
        if let items = group.items {
            return items.reduce(Decimal.zero) { $0 + ($1.price ?? .zero) * Decimal($1.quantity) }
        }
        if let subGroups = group.subGroups {
            return subGroups.reduce(Decimal.zero) { $0 + totalPrice(in: $1) }
        }
        return Decimal.zero
    }
    
    private func collectAllItems(from groups: [SortPipeline.SortGroup]) -> [Item] {
        var result: [Item] = []
        for group in groups {
            if let items = group.items { result.append(contentsOf: items) }
            if let subGroups = group.subGroups { result.append(contentsOf: collectAllItems(from: subGroups)) }
        }
        return result
    }
    
    // MARK: - Flat Items Section
    
    @ViewBuilder
    private func flatItemsSection(items: [Item]) -> some View {
        ForEach(Array(items.enumerated()), id: \.element.id) { idx, item in
            itemRow(
                item: item,
                isChecked: false,
                showSeparator: idx < items.count - 1,
                roundsTop: idx == 0,
                roundsBottom: idx == items.count - 1
            )
                .id(item.id)
                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
 if canEdit {
                    Button(role: .destructive) {
                        Task {
                            if await detailViewModel?.deleteItem(item) != nil {
                                registerDeleteUndo(for: item)
                            }
                        }
                    } label: {
                        Label("Delete", systemImage: "trash")
                    }
                    .tint(.red)
                }
}
                .listRowInsets(Self.rowInsets)
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
        }
    }

    // MARK: - Category Header
    
    private func categoryHeader(label: String, color: String, itemCount: Int) -> some View {
        HStack(spacing: 8) {
            Text(label)
                .font(.quicksand(.subheadline))
                .fontWeight(.medium)
                .foregroundStyle(Color(hex: color))
            Text("(\(itemCount))")
                .font(.quicksand(.caption))
                .foregroundStyle(.tertiary)
            Spacer()
        }
        .padding(.leading, 12)
        .padding(.trailing, 16)
        .padding(.vertical, 8)
        .overlay(alignment: .leading) {
            Rectangle()
                .fill(Color(hex: color))
                .frame(width: 3)
        }
    }
    
    // MARK: - Item Row
    
    /// The quantity capsule, tinted brand-green and briefly enlarged when its item's quantity was
    /// just merged up from a re-add.
    private func quantityBadge(_ text: String, isBumped: Bool) -> some View {
        Text(text)
            .font(.quicksand(.caption))
            .fontWeight(.medium)
            .foregroundStyle(.white)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(Capsule().fill(isBumped ? Color.brandGreen : Color(.systemGray)))
            .scaleEffect(isBumped && !reduceMotion ? 1.18 : 1.0)
            .animation(.easeOut(duration: 0.45), value: isBumped)
    }

    private var isWishListType: Bool { detailViewModel?.typeConfig.fields.priority == true }

    /// Whether the owner has turned on "reveal claims" for this wish list (live from the view model).
    private var isRevealingClaims: Bool {
        viewModel.allLists.first { $0.id == list.id }?.revealClaims ?? false
    }

    private func setRevealClaims(_ reveal: Bool) {
        Task {
            try? await viewModel.setRevealClaims(id: list.id, reveal: reveal)
            await detailViewModel?.reloadClaims()
        }
    }

    /// Gift-givers always see claims on a wish list; the owner only after revealing them.
    private var showsClaims: Bool {
        isWishListType && (!isOwned || isRevealingClaims)
    }

    /// Owners and editors can change the list; viewers can only read (and claim gifts).
    private var canEdit: Bool { viewModel.canEdit(list.id) }

    /// "Received" (when checked) and the priority label, shown under a wish list item's name.
    @ViewBuilder
    private func wishListStatusLine(item: Item, isChecked: Bool) -> some View {
        // Unchecked rows sit under a priority heading when grouped by priority, so the label would repeat it.
        let isGroupedByPriority = !isChecked && activeSortConfig.contains(.priority)
        let priority = isGroupedByPriority ? nil : WISH_PRIORITIES.first { $0.key == item.priority }
        if isChecked || priority != nil {
            HStack(spacing: 6) {
                if isChecked {
                    HStack(spacing: 3) {
                        Image(systemName: "gift.fill")
                        Text("Received")
                    }
                    .foregroundStyle(Color.brandGreen)
                    .fixedSize()
                }
                if let priority {
                    HStack(spacing: 3) {
                        Circle()
                            .fill(Color(hex: priority.color))
                            .frame(width: 7, height: 7)
                        Text(priority.label)
                            .foregroundStyle(.secondary)
                    }
                    .fixedSize()
                }
            }
            .font(.quicksand(.caption))
        }
    }

    /// Opens a wish list item's product link in the browser.
    private func itemLinkButton(_ link: URL, itemName: String) -> some View {
        Link(destination: link) {
            Image(systemName: "arrow.up.right.square")
                .font(.quicksand(.body))
                .foregroundStyle(Color.brandGreen)
                .frame(width: 32, height: 32)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Open link for \(itemName), \(ItemLink.hostLabel(link.absoluteString))")
    }

    private func itemRow(
        item: Item,
        isChecked: Bool,
        showSeparator: Bool = true,
        leadingBar: String? = nil,
        roundsTop: Bool = false,
        roundsBottom: Bool = false
    ) -> some View {
        let isRsvpList = detailViewModel?.typeConfig.fields.rsvpStatus == true
        let isWishList = detailViewModel?.typeConfig.fields.priority == true
        let effectiveIsChecked = detailViewModel?.effectiveIsChecked(for: item) ?? item.isChecked
        let isQuantityBumped = detailViewModel?.quantityBumpedItemId == item.id

        return HStack(spacing: 0) {
            // Main row content
            HStack(spacing: 12) {
                if detailViewModel?.typeConfig.fields.image == true {
                    itemThumbnail(item: item)
                }
                
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.name)
                        .strikethrough(effectiveIsChecked && !isRsvpList && !isWishList)
                        .foregroundStyle(effectiveIsChecked ? .secondary : .primary)
                    if let note = item.note, !note.isEmpty {
                        Text(note)
                            .font(.quicksand(.caption))
                            .foregroundStyle(.secondary)
                            .lineLimit(2)
                    }
                    if isWishList {
                        wishListStatusLine(item: item, isChecked: effectiveIsChecked)
                    }
                    if showsClaims && !effectiveIsChecked, let vm = detailViewModel {
                        ClaimControlsView(
                            item: item,
                            claims: vm.claims(for: item.id),
                            currentUserId: vm.currentUserId,
                            nameFor: vm.displayName(for:),
                            isGiver: !isOwned,
                            onClaim: { quantity in await vm.claim(item.id, quantity: quantity) },
                            onUnclaim: { await vm.unclaim(item.id) }
                        )
                    }
                }

                if detailViewModel?.typeConfig.fields.quantity == true {
                    if item.unit != "each" {
                        quantityBadge("\(item.quantity) \(item.unit)", isBumped: isQuantityBumped)
                    } else if item.quantity > 1 {
                        quantityBadge("×\(item.quantity)", isBumped: isQuantityBumped)
                    }
                }
                
                if detailViewModel?.typeConfig.fields.dueDate == true, let dueDate = item.dueDate {
                    let isOverdue = !effectiveIsChecked &&
                        Calendar.current.startOfDay(for: dueDate) < Calendar.current.startOfDay(for: Date())
                    HStack(spacing: 2) {
                        if item.recurrenceRule != nil {
                            Text("↻")
                                .font(.quicksand(.caption))
                        }
                        Text("Due \(formatDueDateLabel(dueDate))")
                            .font(.quicksand(.caption))
                    }
                    .foregroundStyle(isOverdue ? .red : .secondary)
                }
                
                Spacer()

                if detailViewModel?.typeConfig.fields.url == true, let link = item.url.flatMap(URL.init(string:)) {
                    itemLinkButton(link, itemName: item.name)
                }
                
                if detailViewModel?.typeConfig.fields.price == true {
                    if let price = item.price {
                        Text(formatPrice(price))
                            .font(.quicksand(.subheadline))
                            .foregroundStyle(effectiveIsChecked ? .tertiary : .secondary)
                    }
                }
                
                if detailViewModel?.typeConfig.fields.rsvpStatus == true {
                    if !isChecked && canEdit {
                        Menu {
                            ForEach(["invited", "confirmed", "declined", "maybe", "not_invited"], id: \.self) { status in
                                Button {
                                    Task {
                                        await detailViewModel?.updateItem(item.id, rsvpStatus: status)
                                    }
                                } label: {
                                    HStack {
                                        Text(rsvpDisplayName(for: status))
                                        if item.rsvpStatus == status {
                                            Image(systemName: "checkmark")
                                        }
                                    }
                                }
                            }
                        } label: {
                            Text(rsvpDisplayName(for: item.rsvpStatus ?? "not_invited"))
                                .font(.quicksand(.caption))
                                .fontWeight(.medium)
                                .foregroundStyle(.white)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(
                                    Capsule()
                                        .fill(rsvpColor(for: item.rsvpStatus ?? "not_invited"))
                                )
                        }
                    } else {
                        Text(rsvpDisplayName(for: item.rsvpStatus ?? "not_invited"))
                            .font(.quicksand(.caption))
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .padding(.leading, isRsvpList ? 12 : 0)
            .padding(.trailing, 12)
            .padding(.vertical, 10)
            
            if canEdit {
                // Vertical separator
                Rectangle()
                    .fill(Color(.separator))
                    .frame(width: 1)
                    .padding(.vertical, 6)

                // Edit button zone
                Button {
                    editSheetItem = item
                } label: {
                    Image(systemName: "pencil")
                        .font(.quicksand(.subheadline))
                        .foregroundStyle(.secondary)
                        .frame(width: 44)
                        .frame(maxHeight: .infinity)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.leading, 16)
        .background(Color(.secondarySystemGroupedBackground))
        .overlay(alignment: .bottom) {
            if showSeparator {
                Rectangle()
                    .fill(Color(.separator))
                    .frame(height: 1 / displayScale)
                    .padding(.leading, isRsvpList ? 44 : 0)
            }
        }
        .overlay {
            Color.brandGreen.opacity(highlightedItemId == item.id ? 0.22 : 0)
                .allowsHitTesting(false)
        }
        .contentShape(Rectangle())
        .onTapGesture(count: 2) {
            guard canEdit else { return }
            if isRsvpList {
                Task {
                    await detailViewModel?.toggleItem(item)
                }
            } else {
                detailViewModel?.scheduleToggleItem(item)
            }
        }
        .contextMenu {
            if canEdit {
                itemContextMenu(item: item)
            }
        }
        .overlay(alignment: .leading) {
            if let hex = leadingBar {
                Rectangle()
                    .fill(Color(hex: hex))
                    .frame(width: 3)
            }
        }
        // Last, so the category bar is clipped to the card's corners too.
        .clipShape(Self.cardShape(top: roundsTop, bottom: roundsBottom))
    }
    
    // MARK: - Item Thumbnail
    
    @ViewBuilder
    private func itemThumbnail(item: Item) -> some View {
        if let imageUrl = item.imageUrl, !imageUrl.isEmpty, let url = URL(string: imageUrl) {
            AsyncImage(url: url) { phase in
                switch phase {
                case .success(let image):
                    image
                        .resizable()
                        .scaledToFill()
                case .failure:
                    RoundedRectangle(cornerRadius: 6)
                        .fill(Color(.systemGray5))
                        .overlay {
                            Image(systemName: "exclamationmark.triangle")
                                .font(.quicksand(.caption2))
                                .foregroundStyle(.secondary)
                        }
                case .empty:
                    RoundedRectangle(cornerRadius: 6)
                        .fill(Color(.systemGray5))
                @unknown default:
                    RoundedRectangle(cornerRadius: 6)
                        .fill(Color(.systemGray5))
                }
            }
            .frame(width: 36, height: 36)
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .onTapGesture {
                if canEdit { imagePickerItem = item }
            }
        } else {
            RoundedRectangle(cornerRadius: 6)
                .fill(Color(.systemGray5))
                .frame(width: 36, height: 36)
                .overlay {
                    Image(systemName: "plus")
                        .font(.quicksand(.caption))
                        .foregroundStyle(.secondary)
                }
                .onTapGesture {
                    if canEdit { imagePickerItem = item }
                }
        }
    }
    
    // MARK: - Item Context Menu
    
    @ViewBuilder
    private func itemContextMenu(item: Item) -> some View {
        // Edit Name — always shown
        Button {
            editingItem = item
            editNameText = item.name
            showEditNameAlert = true
        } label: {
            Label("Edit Name", systemImage: "pencil")
        }
        
        // Quantity submenu
        if detailViewModel?.typeConfig.fields.quantity == true {
            Menu {
                ForEach(1...10, id: \.self) { qty in
                    Button {
                        Task {
                            await detailViewModel?.updateItem(item.id, quantity: qty)
                        }
                    } label: {
                        HStack {
                            Text("\(qty)")
                            if item.quantity == qty {
                                Image(systemName: "checkmark")
                            }
                        }
                    }
                }
                
                Divider()
                
                Button {
                    editingItem = item
                    customQuantityText = "\(item.quantity)"
                    showCustomQuantityAlert = true
                } label: {
                    Label("Custom...", systemImage: "number")
                }
            } label: {
                Label("\(detailViewModel?.typeConfig.quantityLabel ?? "Quantity"): \(item.quantity)", systemImage: "number.circle")
            }
        }
        
        // Price submenu
        if detailViewModel?.typeConfig.fields.price == true {
            Menu {
                Button {
                    editingItem = item
                    editPriceText = item.price.map { "\($0)" } ?? ""
                    showEditPriceAlert = true
                } label: {
                    Label("Set Price...", systemImage: "dollarsign.circle")
                }
                
                if item.price != nil {
                    Button(role: .destructive) {
                        Task {
                            await detailViewModel?.updateItem(item.id, clearPrice: true)
                        }
                    } label: {
                        Label("Remove Price", systemImage: "xmark.circle")
                    }
                }
            } label: {
                let priceLabel = item.price.map { formatPrice($0) } ?? "None"
                Label("Price: \(priceLabel)", systemImage: "dollarsign.circle")
            }
        }
        
        // Store submenu
        if detailViewModel?.typeConfig.fields.store == true {
            Menu {
                Button {
                    Task {
                        await detailViewModel?.updateItem(item.id, clearStoreId: true)
                    }
                } label: {
                    HStack {
                        Text("No store")
                        if item.storeId == nil {
                            Image(systemName: "checkmark")
                        }
                    }
                }
                
                Divider()
                
                ForEach(detailViewModel?.stores ?? []) { store in
                    Button {
                        Task {
                            await detailViewModel?.updateItem(item.id, storeId: store.id)
                        }
                    } label: {
                        HStack {
                            Text(store.name)
                            if item.storeId == store.id {
                                Image(systemName: "checkmark")
                            }
                        }
                    }
                }
            } label: {
                let storeName: String = {
                    if let storeId = item.storeId,
                       let store = detailViewModel?.stores.first(where: { $0.id == storeId }) {
                        return store.name
                    }
                    return "None"
                }()
                Label("Store: \(storeName)", systemImage: "storefront")
            }
        }
        
        // Category submenu
        if detailViewModel?.typeConfig.fields.category == true {
            Menu {
                let categories = categoriesForItem(item)
                
                Button {
                    Task {
                        await detailViewModel?.updateItem(item.id, category: "other")
                    }
                } label: {
                    HStack {
                        Text("No category")
                        if item.category == nil || item.category == "other" {
                            Image(systemName: "checkmark")
                        }
                    }
                }
                
                Divider()
                
                ForEach(categories.filter { $0.key != "other" }, id: \.key) { cat in
                    Button {
                        Task {
                            await detailViewModel?.updateItem(item.id, category: cat.key)
                        }
                    } label: {
                        HStack {
                            Text(cat.name)
                            if item.category == cat.key {
                                Image(systemName: "checkmark")
                            }
                        }
                    }
                }
            } label: {
                let categoryName = categoryNameForItem(item)
                Label("Category: \(categoryName)", systemImage: "tag")
            }
        }
        
        // RSVP submenu (guest list only)
        if detailViewModel?.typeConfig.fields.rsvpStatus == true {
            Menu {
                ForEach(["invited", "confirmed", "declined", "maybe", "not_invited"], id: \.self) { status in
                    Button {
                        Task {
                            await detailViewModel?.updateItem(item.id, rsvpStatus: status)
                        }
                    } label: {
                        HStack {
                            Text(rsvpDisplayName(for: status))
                            if item.rsvpStatus == status {
                                Image(systemName: "checkmark")
                            }
                        }
                    }
                }
            } label: {
                let rsvpLabel = rsvpDisplayName(for: item.rsvpStatus ?? "not_invited")
                Label("RSVP: \(rsvpLabel)", systemImage: "person.crop.circle.badge.questionmark")
            }
        }
        
        // Image actions
        if detailViewModel?.typeConfig.fields.image == true {
            Button {
                imagePickerItem = item
            } label: {
                if item.imageUrl != nil && !(item.imageUrl?.isEmpty ?? true) {
                    Label("Change Image", systemImage: "photo")
                } else {
                    Label("Set Image", systemImage: "photo")
                }
            }
            
            if item.imageUrl != nil && !(item.imageUrl?.isEmpty ?? true) {
                Button(role: .destructive) {
                    Task {
                        guard let userId = authViewModel.currentUser?.id else { return }
                        try? await StorageService.deleteItemImage(userId: userId, itemId: item.id)
                        if let index = detailViewModel?.items.firstIndex(where: { $0.id == item.id }) {
                            detailViewModel?.items[index].imageUrl = nil
                        }
                    }
                } label: {
                    Label("Remove Image", systemImage: "xmark.circle")
                }
            }
        }
        
        Divider()
        
        // Delete — always shown
        Button(role: .destructive) {
            Task {
                if await detailViewModel?.deleteItem(item) != nil {
                    registerDeleteUndo(for: item)
                }
            }
        } label: {
            Label("Delete", systemImage: "trash")
        }
    }
    
    // MARK: - Context Menu Helpers
    
    private func categoriesForItem(_ item: Item) -> [CategoryDef] {
        if let vm = detailViewModel, !vm.listCategories.isEmpty {
            return vm.listCategories
        }
        return CategoryDefinitions.defaults
    }
    
    private func categoryNameForItem(_ item: Item) -> String {
        let categories = categoriesForItem(item)
        if let categoryKey = item.category,
           let cat = categories.first(where: { $0.key == categoryKey }) {
            return cat.name
        }
        return "None"
    }
    
    // MARK: - Sorted Checked Section
    
    @ViewBuilder
    private var sortedCheckedSection: some View {
        if let vm = detailViewModel {
            let result = vm.checkedPipelineResult(for: activeSortConfig)
            let allChecked = result.items ?? collectAllItems(from: result.groups) + result.ungrouped
            
            Section {
                if !isCheckedCollapsed || vm.isSearching {
                    ForEach(Array(allChecked.enumerated()), id: \.element.id) { idx, item in
                        itemRow(
                            item: item,
                            isChecked: true,
                            showSeparator: idx < allChecked.count - 1,
                            roundsBottom: idx == allChecked.count - 1
                        )
                            .id(item.id)
                            .swipeActions(edge: .trailing, allowsFullSwipe: true) {
 if canEdit {
                                Button(role: .destructive) {
                                    Task {
                                        if await detailViewModel?.deleteItem(item) != nil {
                                            registerDeleteUndo(for: item)
                                        }
                                    }
                                } label: {
                                    Label("Delete", systemImage: "trash")
                                }
                                .tint(.red)
                            }
}
                            .listRowInsets(Self.rowInsets)
                            .listRowSeparator(.hidden)
                            .listRowBackground(Color.clear)
                    }
                }
            } header: {
                Button {
                    withAnimation(.easeInOut(duration: 0.2)) {
                        isCheckedCollapsed.toggle()
                    }
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "chevron.right")
                            .font(.quicksand(size: 12, weight: .semibold))
                            .foregroundStyle(.secondary)
                            .rotationEffect(.degrees(isCheckedCollapsed ? 0 : 90))
                        
                        Text(detailViewModel?.typeConfig.fields.priority == true ? "Received" : "Crossed")
                            .font(.quicksand(.headline))
                            .foregroundStyle(.primary)
                        
                        Text("(\(allChecked.count))")
                            .font(.quicksand(.subheadline))
                            .foregroundStyle(.secondary)
                        
                        Spacer()
                        
                        // Hidden during a search: it clears every crossed item, not just the matches shown.
                        if canEdit && !vm.isSearching {
                            Button(isWishListType ? "Clear received" : "Clear crossed") {
                                showClearCheckedAlert = true
                            }
                            .font(.quicksand(.subheadline))
                            .foregroundStyle(.red)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color(.secondarySystemGroupedBackground))
                    .clipShape(Self.cardShape(top: true, bottom: isCheckedCollapsed && !vm.isSearching))
                    .padding(.horizontal, Self.sideGutter)
                    .padding(.top, Self.cardGap)
                    .background(Color(.systemGroupedBackground))
                    .contentShape(Rectangle())
                    .environment(\.colorScheme, colorScheme)
                }
                .buttonStyle(.plain)
                .textCase(nil)
                .listRowInsets(EdgeInsets())
            }
        }
    }
    
    // MARK: - Price Formatting
    
    private func formatPrice(_ price: Decimal) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.locale = Locale.current
        return formatter.string(from: price as NSDecimalNumber) ?? "\(price)"
    }
    
    private func formatDueDateLabel(_ date: Date) -> String {
        let formatter = DateFormatter()
        let currentYear = Calendar.current.component(.year, from: Date())
        let dateYear = Calendar.current.component(.year, from: date)
        if dateYear == currentYear {
            formatter.dateFormat = "MMM d"
        } else {
            formatter.dateFormat = "MMM d, yyyy"
        }
        return formatter.string(from: date)
    }
    
    private func rsvpColor(for status: String) -> Color {
        switch status {
        case "confirmed": return Color(hex: "#4caf50")
        case "declined": return Color(hex: "#f44336")
        case "maybe": return Color(hex: "#ff9800")
        case "not_invited": return Color(hex: "#9e9e9e")
        default: return Color(hex: "#42a5f5")
        }
    }
    
    private func rsvpDisplayName(for status: String) -> String {
        switch status {
        case "not_invited": return "Not Yet Invited"
        default: return status.capitalized
        }
    }
    
    // MARK: - Sort Menu
    
    /// Opens the Organize sheet; the first entry in every list options menu.
    private var organizeMenuItem: some View {
        Button {
            showSortSheet = true
        } label: {
            Label("Organize", systemImage: "arrow.up.arrow.down")
        }
        .accessibilityIdentifier("listMenu-organize")
    }

    /// For people who can only view the list: organizing is the one thing they can change.
    private var viewerOptionsMenu: some View {
        Menu {
            organizeMenuItem
        } label: {
            Image(systemName: "ellipsis")
                .font(.quicksand(.subheadline))
                .foregroundStyle(.white)
                .accessibilityLabel("List options")
        }
    }

    // MARK: - List Options Menu
    
    @Environment(\.dismiss) private var dismiss
    
      private var listOptionsMenu: some View {
          Menu {
              organizeMenuItem

              Button {
                  showEditSheet = true
              } label: {
                  Label("Name, Icon & Color", systemImage: "pencil")
              }
              .accessibilityIdentifier("ownerMenu-editNameIconColor")
              
               if ListTypes.getConfig(list.type).fields.store {
                   Button {
                       showManageStoresSheet = true
                   } label: {
                       Label("Manage Stores", systemImage: "storefront")
                   }
                   .accessibilityIdentifier("ownerMenu-manageStores")
               }
              
               if EditListSheet.categorySupportedTypes.contains(list.type) {
                   Button {
                       showManageCategoriesSheet = true
                   } label: {
                       Label("Manage Categories", systemImage: "tag")
                   }
                   .accessibilityIdentifier("ownerMenu-manageCategories")
               }

              Button {
                  showShareSettingsSheet = true
              } label: {
                  Label("Share Settings", systemImage: "person.badge.plus")
              }
 .accessibilityIdentifier("ownerMenu-shareSettings")

              if list.type == "wish_list" {
                  Button {
                      if isRevealingClaims {
                          setRevealClaims(false)
                      } else {
                          showRevealClaimsAlert = true
                      }
                  } label: {
                      Label(isRevealingClaims ? "Hide Claims" : "Reveal Claims", systemImage: isRevealingClaims ? "eye.slash" : "gift")
                  }
              }
              
               Button {
                   showDuplicateSheet = true
               } label: {
                   Label("Duplicate", systemImage: "doc.on.doc")
               }
               .accessibilityIdentifier("ownerMenu-duplicate")

               if isOwned && list.type == "guest_list" {
                  Button {
                      let remaining = (detailViewModel?.items ?? []).filter {
                          ($0.rsvpStatus ?? "not_invited") != "not_invited"
                      }.count

                      if remaining == 0 {
                          toastController.show("Already reset", variant: .info)
                      } else {
                          showResetItemsConfirm = true
                      }
                  } label: {
                      Label("Reset items", systemImage: "arrow.counterclockwise")
                  }
                  .disabled(detailViewModel?.items.isEmpty ?? true)
                  .accessibilityIdentifier("ownerMenu-resetItems")
              }
              
              Divider()
              
              Button(role: .destructive) {
                  showDeleteConfirm = true
              } label: {
                  Label("Delete List", systemImage: "trash")
              }
              .accessibilityIdentifier("ownerMenu-deleteList")
           } label: {
               Image(systemName: "ellipsis")
                   .font(.quicksand(.subheadline))
                   .foregroundStyle(.white)
                   .accessibilityLabel("List options")
           }
           .accessibilityIdentifier("listDetail-ownerMenuButton")
         .alert("Reveal claims?", isPresented: $showRevealClaimsAlert) {
             Button("Cancel", role: .cancel) { }
             Button("Reveal") { setRevealClaims(true) }
         } message: {
             Text("You'll see which gifts people have claimed and who is getting them. This spoils the surprise.")
         }
         .sheet(isPresented: $showShareSettingsSheet) {
             ShareListSheet(
                 list: list,
                 viewModel: viewModel,
                 ownerEmail: authViewModel.currentUser?.email ?? ""
             )
         }
          .sheet(isPresented: $showDuplicateSheet) {
              DuplicateListSheet(
                  list: list,
                  onDuplicate: { name, resetRsvp in
                      showDuplicateSheet = false
                      Task {
                          _ = await viewModel.duplicateList(
                              listId: list.id,
                              newName: name,
                              resetRsvp: resetRsvp,
                              toastController: toastController
                          )
                          dismiss()
                      }
                  },
                  onCancel: {
                      showDuplicateSheet = false
                  }
              )
          }
          .alert("Delete List?", isPresented: $showDeleteConfirm) {
             Button("Cancel", role: .cancel) {}
             Button("Delete", role: .destructive) {
                 Task {
                     await viewModel.deleteList(id: list.id)
                     dismiss()
                 }
             }
         } message: {
             Text("Are you sure you want to delete \"\(list.name)\"? This action cannot be undone.")
         }
         .alert("Reset items", isPresented: $showResetItemsConfirm) {
             Button("Cancel", role: .cancel) {}
             Button("Reset", role: .destructive) {
                 Task {
                     await handleResetItems()
                 }
             }
         } message: {
             let count = detailViewModel?.items.count ?? 0
             Text("Reset all \(count) guest\(count == 1 ? "" : "s")? Reset cannot be undone — all guests will be marked Not Yet Invited.")
         }
     }
     
      private var collaboratorOptionsMenu: some View {
          Menu {
              organizeMenuItem

              Button {
                  showEditSheet = true
              } label: {
                  Label("Name, Icon & Color", systemImage: "pencil")
              }
              .accessibilityIdentifier("collaboratorMenu-editNameIconColor")

              if ListTypes.getConfig(list.type).fields.store {
                  Button {
                      showManageStoresSheet = true
                  } label: {
                      Label("Manage Stores", systemImage: "storefront")
                  }
                  .accessibilityIdentifier("collaboratorMenu-manageStores")
              }

              if EditListSheet.categorySupportedTypes.contains(list.type) {
                  Button {
                      showManageCategoriesSheet = true
                  } label: {
                      Label("Manage Categories", systemImage: "tag")
                  }
                  .accessibilityIdentifier("collaboratorMenu-manageCategories")
               }
           } label: {
               Image(systemName: "ellipsis")
                   .font(.quicksand(.subheadline))
                   .foregroundStyle(.white)
                   .accessibilityLabel("List options")
           }
           .accessibilityIdentifier("listDetail-collaboratorMenuButton")
       }
     
     // MARK: - Suggestions Overlay
    
    private var suggestionsOverlay: some View {
        VStack(spacing: 0) {
            ForEach(filteredSuggestions) { suggestion in
                Button {
                    let fallbackStoreId = selectedStoreId
                    itemName = ""
                    isInputFocused = true
                    Task {
                        await detailViewModel?.addItemFromSuggestion(
                            name: suggestion.name,
                            storeId: suggestion.storeId,
                            fallbackStoreId: fallbackStoreId
                        )
                    }
                } label: {
                    HStack {
                        Image(systemName: "clock.arrow.circlepath")
                            .foregroundStyle(.secondary)
                            .font(.quicksand(.subheadline))
                        Text(suggestion.name)
                            .foregroundStyle(.primary)
                        Spacer()
                        if let storeName = detailViewModel?.storeName(for: suggestion.storeId) {
                            HStack(spacing: 4) {
                                Image(systemName: "storefront")
                                    .font(.quicksand(.caption2))
                                Text(storeName)
                                    .font(.quicksand(.caption))
                            }
                            .foregroundStyle(.secondary)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                
                if suggestion != filteredSuggestions.last {
                    Divider()
                        .padding(.leading, 44)
                }
            }
        }
        .background(Color(.secondarySystemGroupedBackground))
        .overlay(alignment: .top) {
            Divider()
        }
    }
    
    // MARK: - Add Item Toolbar
    
    private var addItemToolbar: some View {
        HStack(spacing: 12) {
            if detailViewModel?.typeConfig.fields.store == true {
                if let vm = detailViewModel, !vm.stores.isEmpty {
                    storePicker(stores: vm.stores)
                }
            }
            
            TextField(list.type == "guest_list" ? "Add guest..." : "Add an item...", text: $itemName)
                .textFieldStyle(.plain)
                .focused($isInputFocused)
                .submitLabel(.done)
                .onSubmit {
                    handleAddItem()
                }
            
            Button {
                handleAddItem()
            } label: {
                Image(systemName: "plus.circle.fill")
                    .font(.quicksand(.title2))
                    .foregroundStyle(isItemNameEmpty ? Color(.tertiaryLabel) : listColor)
            }
            .disabled(isItemNameEmpty)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(Color(.secondarySystemGroupedBackground))
        .overlay(alignment: .top) {
            Divider()
        }
    }
    
    // MARK: - Store Picker
    
    private func storePicker(stores: [Store]) -> some View {
        Menu {
            Button {
                selectedStoreId = nil
            } label: {
                HStack {
                    Text("No store")
                    if selectedStoreId == nil {
                        Image(systemName: "checkmark")
                    }
                }
            }
            
            Divider()
            
            ForEach(stores) { store in
                Button {
                    selectedStoreId = store.id
                } label: {
                    HStack {
                        Text(store.name)
                        if selectedStoreId == store.id {
                            Image(systemName: "checkmark")
                        }
                    }
                }
            }
        } label: {
            if let storeId = selectedStoreId,
               let store = stores.first(where: { $0.id == storeId }) {
                let storeColor = store.color.flatMap { Color(hex: $0) } ?? Color.secondary
                VStack(spacing: 2) {
                    Image(systemName: "storefront")
                        .font(.quicksand(.subheadline))
                        .foregroundStyle(storeColor)
                    Text(store.name)
                        .font(.quicksand(.caption2))
                        .foregroundStyle(storeColor)
                        .lineLimit(1)
                }
            } else {
                Image(systemName: "storefront")
                    .font(.quicksand(.subheadline))
                    .foregroundStyle(.secondary)
            }
        }
        .menuStyle(.borderlessButton)
    }
    
    // MARK: - Actions
    
    private func selectSortConfig(_ config: [SortLevel]?) async {
        do {
            if isOwned {
                try await PreferenceService.updateListSortConfig(listId: list.id, config: config)
            } else {
                let email = authViewModel.currentUser?.email ?? ""
                try await PreferenceService.updateShareSortConfig(listId: list.id, email: email, config: config)
            }
            if let config = config {
                activeSortConfig = config
            } else {
                activeSortConfig = PreferenceService.effectiveSortConfig(
                    for: GatherList(id: list.id, ownerId: list.ownerId, name: list.name, sortConfig: nil, type: list.type, createdAt: list.createdAt),
                    userPreferences: userPreferences,
                    shareSortConfig: nil
                )
            }
        } catch {
            print("[ListDetailView] Failed to update sort config: \(error.localizedDescription)")
        }
    }
    
    private func handleAddItem() {
        let trimmedName = itemName.trimmingCharacters(in: .whitespaces)
        guard !trimmedName.isEmpty else { return }
        
        Task {
            await detailViewModel?.addItem(name: trimmedName, storeId: selectedStoreId)
            itemName = ""
            isInputFocused = true
        }
    }
    
    // MARK: - Data Loading
    
    private func initializeDetailViewModel() async {
        guard let userId = authViewModel.currentUser?.id else {
            print("[ListDetailView] No authenticated user, cannot create detail view model")
            return
        }
        let vm = ListDetailViewModel(list: list, userId: userId)
        vm.undoManager = undoManager
        detailViewModel = vm
    }
    
    private func loadShareInfo() async {
        guard isOwned else { return }
        do {
            let shares = try await ListService.fetchSharesForList(listId: list.id)
            shareCount = shares.count
        } catch {
            print("[ListDetailView] Failed to load shares: \(error.localizedDescription)")
        }
    }
    
    private func loadNotificationStatus() async {
        if let prefs = try? await NotificationPreferenceService.fetchPreferences(listId: list.id) {
            hasNotificationsEnabled = prefs.itemAdded || prefs.itemChecked || prefs.rsvpChanged || prefs.collaboratorJoined
        } else {
            hasNotificationsEnabled = false
        }
    }

    private func handleResetItems() async {
        guard let detailViewModel else { return }

        guard let affectedCount = await detailViewModel.resetRsvp() else {
            toastController.show("Couldn't reset — try again", variant: .error)
            return
        }

        guard affectedCount > 0 else {
            toastController.show("Already reset", variant: .info)
            return
        }
        toastController.show("Reset \(affectedCount) guest\(affectedCount == 1 ? "" : "s")", variant: .success)
    }
    
    private func loadSortPreferences() async {
        do {
            let prefs = try await PreferenceService.fetchUserPreferences()
            userPreferences = prefs
            activeSortConfig = PreferenceService.effectiveSortConfig(
                for: list,
                userPreferences: prefs,
                shareSortConfig: isOwned ? nil : shareSortConfig
            )
        } catch {
            print("[ListDetailView] Failed to load sort preferences: \(error.localizedDescription)")
        }
    }
    
    private func subscribeToPreferences() async {
        guard preferencesRealtime == nil,
              let userId = try? await SupabaseManager.shared.client.auth.session.user.id else { return }

        let subscriptions = RealtimeSubscriptions(label: "ListDetailView")
        preferencesRealtime = subscriptions
        let channel = subscriptions.channel("user-preferences-\(userId.uuidString)")
        let changes = channel.postgresChange(
            AnyAction.self,
            schema: "public",
            table: "user_preferences",
            filter: .eq("user_id", value: userId)
        )
        let reload: @MainActor () async -> Void = {
            PreferenceService.clearCache()
            await loadSortPreferences()
        }
        subscriptions.on(changes, perform: reload)
        subscriptions.start(onCatchUp: reload)
    }
    
    // MARK: - Undo Registration
    
    private func registerDeleteUndo(for item: Item) {
        undoManager.registerUndo(withTarget: UndoHelper.shared) { _ in
            Task { @MainActor in
                await self.detailViewModel?.restoreItem(item)
            }
        }
        undoManager.setActionName("Delete \(item.name)")
    }
    
    private func registerClearCheckedUndo(for items: [Item]) {
        guard !items.isEmpty else { return }
        undoManager.registerUndo(withTarget: UndoHelper.shared) { _ in
            Task { @MainActor in
                await self.detailViewModel?.restoreItems(items)
            }
        }
        let count = items.count
        undoManager.setActionName("Clear \(count) Checked Item\(count == 1 ? "" : "s")")
    }
}

/// NSObject target for UndoManager since SwiftUI views are value types.
final class UndoHelper: NSObject {
    static let shared = UndoHelper()
}

extension Notification.Name {
    /// Posted when the device is shaken while no text field is being edited.
    static let deviceDidShake = Notification.Name("GatherListsDeviceDidShake")
}

extension UIWindow {
    /// Forwards shakes to SwiftUI. A shake during text editing is left to the
    /// system so its built-in "Undo Typing" prompt keeps working.
    open override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        super.motionEnded(motion, with: event)
        guard motion == .motionShake, !hasTextInputFirstResponder(in: self) else { return }
        NotificationCenter.default.post(name: .deviceDidShake, object: nil)
    }

    private func hasTextInputFirstResponder(in view: UIView) -> Bool {
        if view.isFirstResponder { return view is UITextInput }
        return view.subviews.contains { hasTextInputFirstResponder(in: $0) }
    }
}

/// Offers to undo the most recent action when the device is shaken.
private struct ShakeToUndoModifier: ViewModifier {
    let undoManager: UndoManager

    @State private var isPromptPresented = false
    @State private var promptTitle = ""

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: .deviceDidShake)) { _ in
                guard UIAccessibility.isShakeToUndoEnabled, undoManager.canUndo else { return }
                promptTitle = undoManager.undoMenuItemTitle
                isPromptPresented = true
            }
            .alert(promptTitle, isPresented: $isPromptPresented) {
                Button("Undo") { undoManager.undo() }
                Button("Cancel", role: .cancel) { }
            }
    }
}

extension View {
    /// Shows an undo prompt for `undoManager` when the device is shaken.
    func shakeToUndo(_ undoManager: UndoManager) -> some View {
        modifier(ShakeToUndoModifier(undoManager: undoManager))
    }
}

/// Gift-claim status and actions for one wish-list item. Givers can claim, change how
/// many they're getting, or unclaim; the owner (with claims revealed) only sees the status.
private struct ClaimControlsView: View {
    let item: Item
    let claims: [ItemClaim]
    let currentUserId: UUID
    let nameFor: (UUID) -> String
    let isGiver: Bool
    let onClaim: (Int) async -> String?
    let onUnclaim: () async -> String?

    @State private var isBusy = false
    @State private var errorMessage: String?

    private var total: Int { max(item.quantity, 1) }
    private var claimedCount: Int { claims.reduce(0) { $0 + $1.quantity } }
    private var mine: ItemClaim? { claims.first { $0.claimedBy == currentUserId } }
    private var remaining: Int { max(total - claimedCount, 0) }

    private var status: String? {
        if total > 1 && claimedCount > 0 {
            var text = "\(claimedCount) of \(total) claimed"
            if let mine { text += " · you're getting \(mine.quantity)" }
            return text
        }
        if mine != nil { return "You're getting this" }
        let others = claims.map { nameFor($0.claimedBy) }
        return others.isEmpty ? nil : "Claimed by \(others.joined(separator: ", "))"
    }

    var body: some View {
        if isGiver || status != nil {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    if let status {
                        Text(status)
                            .foregroundStyle(mine != nil ? Color.brandGreen : .secondary)
                            .fontWeight(mine != nil ? .semibold : .regular)
                    }
                    if isGiver { giverActions }
                }
                if let errorMessage {
                    Text(errorMessage).foregroundStyle(.red)
                }
            }
            .font(.quicksand(.caption))
            .disabled(isBusy)
        }
    }

    @ViewBuilder
    private var giverActions: some View {
        if let mine {
            if total > 1 && mine.quantity + remaining > 1 {
                Menu {
                    Picker("How many", selection: Binding(
                        get: { mine.quantity },
                        set: { count in run { await onClaim(count) } }
                    )) {
                        ForEach(1...(mine.quantity + remaining), id: \.self) { count in
                            Text("\(count)").tag(count)
                        }
                    }
                } label: {
                    Text("Change")
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .background(Capsule().stroke(Color.brandGreen))
                }
                .accessibilityLabel("Change how many \(item.name) you're getting")
            }
            Button("Unclaim") { run { await onUnclaim() } }
                .buttonStyle(.bordered)
                .controlSize(.mini)
        } else if remaining > 0 {
            Button(claimedCount > 0 ? "I'll get one" : "I'm getting this") { run { await onClaim(1) } }
                .buttonStyle(.borderedProminent)
                .tint(Color.brandGreen)
                .controlSize(.mini)
        }
    }

    private func run(_ action: @escaping () async -> String?) {
        isBusy = true
        errorMessage = nil
        Task {
            errorMessage = await action()
            isBusy = false
        }
    }
}

/// Colours the navigation bar with the list colour and keeps its title and buttons white.
private struct ListNavigationBarStyle: ViewModifier {
    let color: Color

    @State private var isResynced = false

    private static let resyncDelay: Duration = .seconds(1)

    func body(content: Content) -> some View {
        content
            .toolbarColorScheme(.dark, for: .navigationBar)
            .toolbarBackground(isResynced ? color : color.opacity(0.999), for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            // A list pushed while a sheet is still animating away (the restored list
            // right after email sign-in) never gets its bar styling applied, and the
            // bar stays unstyled until the toolbar background next changes. Changing
            // it imperceptibly once that animation is over makes SwiftUI apply it.
            .task {
                try? await Task.sleep(for: Self.resyncDelay)
                isResynced = true
            }
    }
}
