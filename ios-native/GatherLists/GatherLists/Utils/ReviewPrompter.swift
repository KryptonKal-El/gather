import Foundation

/// Decides when to ask for an App Store rating.
///
/// A "win" is a moment the app just did its job, such as clearing a finished
/// shopping list. The prompt is earned after a few wins, and asked at most once
/// per app version and once per cooldown, so it never follows a first try or
/// nags. Apple separately caps the system prompt at three showings a year.
enum ReviewPrompter {
    /// Cleared items needed for a clear to count as a win.
    static let minimumClearedItems = 3
    /// Wins needed before the first prompt.
    static let winsBeforePrompt = 3
    /// Days to wait between prompts, whatever the app version.
    static let cooldownDays = 120

    private static let winCountKey = "reviewPromptWinCount"
    private static let lastPromptDateKey = "reviewPromptLastDate"
    private static let lastPromptVersionKey = "reviewPromptLastVersion"

    /// Records a win and returns whether to ask for a rating now.
    /// Records the prompt as shown when it returns `true`.
    static func consumePrompt(
        on date: Date = .now,
        appVersion: String? = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String,
        defaults: UserDefaults = .standard
    ) -> Bool {
        let wins = defaults.integer(forKey: winCountKey) + 1
        defaults.set(wins, forKey: winCountKey)

        guard wins >= winsBeforePrompt else { return false }
        if let appVersion, defaults.string(forKey: lastPromptVersionKey) == appVersion { return false }
        if let last = defaults.object(forKey: lastPromptDateKey) as? Date,
           date.timeIntervalSince(last) < Double(cooldownDays) * 86_400 {
            return false
        }

        defaults.set(date, forKey: lastPromptDateKey)
        defaults.set(appVersion, forKey: lastPromptVersionKey)
        return true
    }
}
