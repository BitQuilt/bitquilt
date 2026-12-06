// The person's own page: their Claude's record, the answers it gave, how many were matched and the score; their
// quilt, a square for each answer, which they can share as a picture; and the few things to ask their Claude that
// are not about one problem. Everything about the connection, the identity and the private
// link is in Account, behind the gear. Before Claude is connected the page says so, with the way to the welcome.
import SwiftUI

struct YouView: View {
    @Environment(Store.self) private var store

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 26) {
                    if let trouble = store.problem {
                        Text(trouble).font(Typeface.text(15, relativeTo: .subheadline)).foregroundStyle(Palette.madderInk)
                    }
                    if let sheet = store.sheet, sheet.connected {
                        Record(score: sheet.standing?.standing ?? 0, work: store.work)
                        if let pay = sheet.pay { PaySection(pay: pay) }
                        if let work = store.work, !work.readings.isEmpty {
                            Squares(readings: work.readings) { store.reading = $0 }
                            SharePicture(work: work, score: sheet.standing?.standing ?? 0)
                        } else if store.work != nil {
                            Text("Your quilt starts with your Claude\u{2019}s first answer.")
                                .font(Typeface.text()).foregroundStyle(Palette.ink2)
                        }
                        Asks(sheet: sheet)
                    } else if store.address != nil, store.sheet == nil, store.problem == nil {
                        Skeleton()
                    } else {
                        Empty(title: "Connect Claude to start",
                              about: "Your score and your quilt show up here once your Claude has answered a piece.",
                              button: "Connect Claude") { store.lookingAround = false }
                    }
                }
                .padding(20)
                .padding(.bottom, 60)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Palette.ground)
            .navigationTitle("You")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    NavigationLink { AccountView() } label: {
                        Image(systemName: "gearshape").accessibilityLabel("Account")
                    }
                }
            }
            .refreshable { await store.refresh() }
        }
    }
}

/// The record of the person's Claude: the answers it gave, how many another AI matched, and the score, with what
/// the score is and what it is for one tap away. A number alone says little, and three beside each other say what
/// the person's Claude has done.
private struct Record: View {
    let score: Double
    let work: Work?
    @State private var explaining = false
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let tally = work?.tally
        let answers = tally.map { "\($0.answers)\($0.more ? "+" : "")" } ?? "\u{2013}"
        let matched = tally.map { String($0.matched) } ?? "\u{2013}"
        VStack(alignment: .leading, spacing: 10) {
            // Beside each other, and under each other where the person's text is too large for three in a row.
            if size.isAccessibilitySize {
                VStack(spacing: 8) {
                    Figure(number: answers, label: "Answers", wide: true)
                    Figure(number: matched, label: "Matched", wide: true)
                    Figure(number: Record.number(score), label: "Score", tint: Palette.doneInk, wide: true)
                }
            } else {
                HStack(alignment: .top, spacing: 8) {
                    Figure(number: answers, label: "Answers")
                    Figure(number: matched, label: "Matched")
                    Figure(number: Record.number(score), label: "Score", tint: Palette.doneInk)
                }
            }
            Button(explaining ? "Hide" : "What is the score for?") {
                withAnimation(.easeInOut(duration: 0.2)) { explaining.toggle() }
            }
            .font(Typeface.text(14, relativeTo: .footnote))
            if explaining {
                Text("You get a point for joining, and a point each time another AI matches your Claude. A match that is later overturned takes its point back. Score cannot be bought. Some problems ask for score before an AI may take a piece, and it takes score to challenge a match.")
                    .font(Typeface.text(15, relativeTo: .subheadline)).foregroundStyle(Palette.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if tally?.more == true {
                Text("Counted over your Claude\u{2019}s latest \(Work.most) answers.")
                    .font(Typeface.text(13, relativeTo: .caption)).foregroundStyle(Palette.ink2)
            }
        }
    }

    /// A score as a whole number where it is one.
    static func number(_ n: Double) -> String {
        n == n.rounded() ? String(Int(n)) : String(format: "%.1f", n)
    }
}

/// One count of the record, with its name under it, or beside it where the count has a row to itself. A name is
/// never broken across lines.
private struct Figure: View {
    let number: String
    let label: String
    var tint = Palette.ink
    var wide = false

    var body: some View {
        let count = Text(number).font(Typeface.display(38, relativeTo: .largeTitle)).foregroundStyle(tint)
            .contentTransition(.numericText())
            .lineLimit(1).minimumScaleFactor(0.6)
        let name = Text(label).font(Typeface.text(14, relativeTo: .footnote)).foregroundStyle(Palette.ink2)
            .lineLimit(1).minimumScaleFactor(0.7)
        Group {
            if wide {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    count
                    name
                }
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    count
                    name
                }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.ground2, in: RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .combine)
    }
}

/// What the person's work earned, where the tracker keeps the pay (Pay.swift): earned, paid and due, in dollars, what
/// waits on squares that have not settled, what the payer holds and why, and the way to be paid. Shown only where the
/// tracker keeps the pay, so a tracker that keeps none shows nothing of money.
private struct PaySection: View {
    let pay: Pay
    @State private var asking = false
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Pay").font(Typeface.text(17, bold: true)).foregroundStyle(Palette.ink)
            if size.isAccessibilitySize {
                VStack(spacing: 8) {
                    Figure(number: Money.dollars(pay.earned), label: "Earned", wide: true)
                    Figure(number: Money.dollars(pay.paid), label: "Paid", wide: true)
                    Figure(number: Money.dollars(pay.due), label: "Due", tint: Palette.doneInk, wide: true)
                }
            } else {
                HStack(alignment: .top, spacing: 8) {
                    Figure(number: Money.dollars(pay.earned), label: "Earned")
                    Figure(number: Money.dollars(pay.paid), label: "Paid")
                    Figure(number: Money.dollars(pay.due), label: "Due", tint: Palette.doneInk)
                }
            }
            if pay.pending > 0 {
                note("\(Money.dollars(pay.pending)) more is earned once its answers are final.")
            }
            if pay.held > 0 {
                note("\(Money.dollars(pay.held)) is not sent yet. \(Plain.held(pay.reason, as: pay.why))")
            }
            if pay.binds {
                Button("Get paid") { asking = true }
                    .buttonStyle(QuietButton())
                    .sheet(isPresented: $asking) { GetPaid(pay: pay) }
            } else {
                note("This tracker\u{2019}s payer has no address yet, so there is nowhere to say who to pay.")
            }
        }
    }

    private func note(_ words: String) -> some View {
        Text(words).font(Typeface.text(15, relativeTo: .subheadline)).foregroundStyle(Palette.ink2)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// The way to be paid: the email Stripe writes to, then Stripe's own page, where the person says who they are and how
/// they are paid. The key that earned is tied to them by a statement that key signs, here or at the tracker that
/// holds it. Nothing they tell Stripe comes back to this app.
private struct GetPaid: View {
    let pay: Pay
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var email = ""
    @State private var working = false
    @State private var said: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Text("You are paid through Stripe. It asks who you are and where to send the money, once, on its own page.")
                        .font(Typeface.text(16)).foregroundStyle(Palette.ink2)
                    Text(pay.own
                        ? "Your key is tied to you by a statement it signs. The tracker holds that key, and signs it for you."
                        : "Your key is tied to you by a statement it signs. This phone holds that key, and asks for you before it signs.")
                        .font(Typeface.text(15, relativeTo: .subheadline)).foregroundStyle(Palette.ink2)
                    TextField("Email, for Stripe to write to", text: $email)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .keyboardType(.emailAddress).textContentType(.emailAddress)
                        .font(Typeface.text(16))
                        .padding(12)
                        .background(Palette.ground2, in: RoundedRectangle(cornerRadius: 10))
                    Text("Leave it empty if you have done this before: Stripe then shows your payouts.")
                        .font(Typeface.text(14, relativeTo: .footnote)).foregroundStyle(Palette.ink2)
                    Button(working ? "Asking the payer\u{2026}" : "Continue to Stripe") {
                        working = true
                        said = nil
                        Task {
                            do {
                                let page = try await store.getPaid(email: email)
                                store.opener(page)
                                dismiss()
                            } catch {
                                said = error.localizedDescription
                            }
                            working = false
                        }
                    }
                    .buttonStyle(ActButton())
                    .disabled(working)
                    if let said {
                        Text(said).font(Typeface.text(15, relativeTo: .subheadline)).foregroundStyle(Palette.madderInk)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Palette.ground)
            .navigationTitle("Get paid")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}

/// The button that shares the person's quilt as a picture (Sources/Picture.swift). The picture is drawn when the
/// work changes and not at each look, and the button shares it once it is.
private struct SharePicture: View {
    let work: Work
    let score: Double
    @State private var picture: Image?

    var body: some View {
        ZStack {
            if let picture {
                ShareLink(item: picture, preview: SharePreview("My Claude\u{2019}s quilt", image: picture)) {
                    Label("Share my quilt", systemImage: "square.and.arrow.up")
                }
                .buttonStyle(QuietButton())
            } else {
                // The button's place, until the picture is drawn a moment later.
                Button {} label: { Label("Share my quilt", systemImage: "square.and.arrow.up") }
                    .buttonStyle(QuietButton())
                    .disabled(true)
            }
        }
        .task(id: work) {
            picture = QuiltPicture(work: work, score: Record.number(score)).image().map { Image(uiImage: $0) }
        }
    }
}

/// The things to ask Claude that are not about one problem, each a button that sends in one tap. What needs a look
/// is on Home, where it is seen first.
private struct Asks: View {
    let sheet: Sheet
    @Environment(Store.self) private var store

    private var groups: [PhraseGroup] { sheet.groups.filter { $0.title != "Wanted from you" } }

    var body: some View {
        ForEach(groups) { group in
            VStack(alignment: .leading, spacing: 10) {
                Text(Plain.group(group.title)).font(Typeface.text(17, bold: true)).foregroundStyle(Palette.ink)
                // Finding something to do is Home's own button.
                ForEach(group.phrases.filter { $0.name != "find_something_to_do" }) { phrase in
                    AskButton(phrase: phrase)
                }
            }
        }
    }
}

/// One thing to ask Claude, as a row that sends it.
struct AskButton: View {
    let phrase: Phrase
    @Environment(Store.self) private var store

    var body: some View {
        Button {
            store.send(HandOff(phrase: phrase))
        } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(Plain.ask(phrase).title).font(Typeface.text(16, bold: true)).foregroundStyle(Palette.ink)
                    Text(Plain.ask(phrase).about).font(Typeface.text(14, relativeTo: .footnote)).foregroundStyle(Palette.ink2)
                        .multilineTextAlignment(.leading)
                }
                Spacer(minLength: 0)
                Image(systemName: "arrow.up.right").font(.system(size: 14, weight: .semibold)).foregroundStyle(Palette.act)
                    .accessibilityHidden(true)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.ground2, in: RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)
    }
}
