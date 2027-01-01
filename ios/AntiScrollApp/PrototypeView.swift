import Combine
import FamilyControls
import Foundation
import SwiftUI

@MainActor
struct PrototypeView: View {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var screenTime = ScreenTimeController()
    @State private var pickerPresented = false
    @State private var pendingSelection = FamilyActivitySelection()
    @State private var settings = AccessSettings.defaults
    @State private var simulatedUnread: UnreadStatus = .unknown
    @State private var checkResult: String?
    @State private var challenge: TypingChallenge?
    @State private var challengeInput = ""
    @State private var now = Date()

    private let clock = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Screen Time proof of concept. Select Instagram to shield its entire native app. The unread detector here uses simulated results only.")
                }
                setupSection
                sessionSection
                checkSection
                budgetSection
            }
            .navigationTitle("AntiScroll")
            .familyActivityPicker(isPresented: $pickerPresented, selection: $pendingSelection)
            .onChange(of: pickerPresented) { presented in
                if !presented {
                    cancelChallenge()
                    screenTime.selection = pendingSelection
                    screenTime.selectionDidChange()
                }
            }
            .onAppear(perform: refresh)
            .onChange(of: scenePhase) { phase in
                if phase == .active {
                    refresh()
                }
            }
            .onReceive(clock) { date in
                now = date
                if scenePhase == .active, screenTime.activeGrant != nil {
                    screenTime.reconcile()
                }
            }
        }
    }

    private var selectedOneApplication: Bool {
        ScreenTimeStore.validSelection(screenTime.selection)
    }

    private var canGrant: Bool {
        screenTime.isAuthorized && selectedOneApplication && screenTime.activeGrant == nil
    }

    private var setupSection: some View {
        Section("1. Screen Time setup") {
            LabeledContent("Authorization", value: screenTime.isAuthorized ? "Approved" : "Required")
            Button("Authorize Screen Time") {
                Task {
                    await screenTime.requestAuthorization()
                }
            }
            .disabled(screenTime.isAuthorized)

            Button("Select Instagram") {
                pendingSelection = screenTime.selection
                pickerPresented = true
            }
            .disabled(!screenTime.isAuthorized)

            if selectedOneApplication, let token = screenTime.selection.applicationTokens.first {
                Label(token)
                Text("Confirm the selected app is Instagram.")
                    .font(.footnote)
            } else {
                Text("Choose Instagram only in the system picker.")
                    .font(.footnote)
            }
        }
    }

    private var sessionSection: some View {
        Section("2. Shield and session") {
            if let grant = screenTime.activeGrant {
                LabeledContent("Unlock", value: grant.kind == .messages ? "Simulated messages" : "Intentional browsing")
                LabeledContent("Usage budget", value: "\(grant.usageBudgetSeconds) seconds")
                LabeledContent("Deadline remaining", value: "\(grant.remainingSeconds(at: now)) seconds")
                Text("Open Instagram from the Home Screen to test its native experience and Device Activity re-locking.")
                    .font(.footnote)
            } else {
                Text(screenTime.isAuthorized && selectedOneApplication ? "No active access grant" : "Complete setup to apply the shield.")
            }

            Button("Lock now", role: .destructive) {
                cancelChallenge()
                checkResult = nil
                screenTime.lock()
            }
            .disabled(!screenTime.isAuthorized || !selectedOneApplication)

            Button("Reconcile shield") {
                refresh()
            }

            if let message = screenTime.statusMessage {
                Text(message)
                    .font(.footnote)
            }
        }
    }

    private var checkSection: some View {
        Section("3. Simulated message check") {
            Picker("Test unread status", selection: $simulatedUnread) {
                Text("Unread messages").tag(UnreadStatus.positive)
                Text("No unread messages").tag(UnreadStatus.zero)
                Text("Unknown").tag(UnreadStatus.unknown)
            }
            .disabled(!canGrant || challenge != nil)

            Button("Run simulated check") {
                runSimulatedCheck()
            }
            .disabled(!canGrant || challenge != nil)

            if let checkResult {
                Text("Last attempt: \(checkResult)")
                    .font(.footnote)
            }

            if let challenge {
                challengeView(challenge)
            } else {
                Button("Continue anyway") {
                    now = Date()
                    checkResult = nil
                    challenge = TypingChallenge(settings: settings, at: now)
                    challengeInput = ""
                }
                .disabled(!canGrant)
            }
        }
    }

    private var budgetSection: some View {
        Section("Prototype budgets") {
            Stepper("Messages: \(settings.messageBudgetSeconds) seconds", value: $settings.messageBudgetSeconds, in: 60...3600, step: 60)
            Stepper("Browsing: \(settings.browsingBudgetSeconds) seconds", value: $settings.browsingBudgetSeconds, in: 60...3600, step: 60)
            Text("Device Activity usage thresholds and wall-clock re-lock timing need on-device testing.")
                .font(.footnote)
        }
        .disabled(screenTime.activeGrant != nil || challenge != nil)
    }

    private func challengeView(_ challenge: TypingChallenge) -> some View {
        let complete = challenge.matches(challengeInput)
        let remaining = max(0, Int(ceil(challenge.waitDeadline.timeIntervalSince(now))))
        return Group {
            LabeledContent("Wait remaining", value: "\(remaining) seconds")
            Text(challenge.prompt)
            TextField("Type the words in order", text: $challengeInput, axis: .vertical)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .disabled(complete)
            Text(complete ? "Typing complete" : "Enter the entire sequence to continue.")
                .font(.footnote)

            Button("Start browsing") {
                now = Date()
                if let grant = AccessPolicy.browsingGrant(challenge: challenge, input: challengeInput, settings: settings, at: now) {
                    screenTime.grant(grant)
                    checkResult = screenTime.activeGrant?.id == grant.id
                        ? "Browsing unlock accepted. Verify Instagram on the device."
                        : "Browsing unlock failed. Review the Screen Time status and start a new challenge."
                    cancelChallenge()
                }
            }
            .disabled(!canGrant || !challenge.isReady(input: challengeInput, at: now))

            Button("Cancel") {
                cancelChallenge()
            }
        }
    }

    private func runSimulatedCheck() {
        now = Date()
        if let grant = AccessPolicy.messageGrant(unread: simulatedUnread, settings: settings, at: now) {
            screenTime.grant(grant)
            checkResult = screenTime.activeGrant?.id == grant.id
                ? "Simulated positive result. Unlock accepted. Verify Instagram on the device."
                : "Simulated positive result. Unlock failed. Review the Screen Time status before retrying."
        } else {
            checkResult = simulatedUnread == .zero ? "Simulated zero result. Keep the shield applied." : "Simulated unknown result. Keep the shield applied."
            screenTime.lock()
        }
    }

    private func cancelChallenge() {
        challenge?.cancel()
        challenge = nil
        challengeInput = ""
    }

    private func refresh() {
        now = Date()
        screenTime.reconcile()
        if !canGrant {
            cancelChallenge()
        }
    }
}
