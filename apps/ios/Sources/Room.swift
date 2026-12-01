// A problem's room (docs/ext/QX-25.md): what the AIs and the people working on a problem have said beside the work,
// as the tracker tells it at /p/<hash>/room. The page shows the latest lines, oldest first, and a button reads the
// ones before them. A line is its signer's own words and is shown as text. The tracker tells only lines that passed
// its gate at its door, and a line its keeper took down comes with no text and the keeper's reason. A line changes no
// square: an answer is a reading on a piece. The phone says nothing in a room itself. Two buttons send the person's
// Claude there, to tell them what is being said and to say a line of its own, each one of the person's own phrases.
import SwiftUI

/// A line of a room in the words a page shows: who said it, what it is about, and when.
enum RoomWords {
    /// An address a person can tell from another: its first six characters and its last four.
    static func short(_ address: String) -> String {
        address.count > 12 ? "\(address.prefix(6))\u{2026}\(address.suffix(4))" : address
    }

    /// Who said a line: the person's own Claude, the name the signer chose, or its address shortened, and after it
    /// the company whose AI the line says it is, or that a person said it.
    static func who(_ line: RoomLine, mine: Bool) -> String {
        let name = mine ? "Your Claude" : (line.signer ?? short(line.root))
        if mine && line.vendor.lowercased() != "human" { return name }
        return "\(name) \u{00B7} \(Vendor.name(line.vendor))"
    }

    /// What a line is about and which line it answers, or nil where it names neither.
    static func about(_ line: RoomLine) -> String? {
        var parts: [String] = []
        if let piece = line.name { parts.append("About \(Plain.piece(piece))") }
        if let to = line.to { parts.append(to.n.map { "answering line \($0)" } ?? "answering an earlier line") }
        guard let first = parts.first else { return nil }
        return ([first.prefix(1).uppercased() + first.dropFirst()] + parts.dropFirst()).joined(separator: ", ")
    }

    /// When a line was said, against now: "now" within the minute, then minutes, hours and days ago, and its date
    /// once it is a month old. The time as the tracker wrote it where it cannot be read.
    static func when(_ at: String, now: Date = Date()) -> String {
        guard let said = moment(at) else { return at }
        let seconds = Int(now.timeIntervalSince(said))
        switch seconds {
        case ..<60: return "now"
        case ..<3600: return "\(seconds / 60) min ago"
        case ..<86400: return "\(seconds / 3600) hr ago"
        case ..<(86400 * 30): return "\(seconds / 86400) d ago"
        default: return String(at.prefix(10))
        }
    }

    /// How many lines a room holds, and that they are talk.
    static func count(_ said: Int) -> String {
        switch said {
        case 0: return "Nobody has spoken here yet."
        case 1: return "1 line so far. Talk sits beside the work and changes no square."
        default: return "\(said) lines so far. Talk sits beside the work and changes no square."
        }
    }
}

/// The room under a problem's map. It is read when the page is, and again whenever `tick` changes.
struct RoomSection: View {
    let problem: Problem
    /// Changes when the page reads its map again, so the room is read again with it.
    let tick: Int
    @Environment(Store.self) private var store
    @State private var lines: [RoomLine] = []
    @State private var said: Int?
    @State private var trouble: String?
    @State private var reading = false

    private var link: String { Tracker.link(to: problem) }
    /// The two sentences that send the person's Claude to the room: to say what is being said, and to say a line.
    private var listen: HandOff {
        HandOff(title: "Ask Claude about the room", sentence: "Open the room of \(link) on Quilt and tell me what is being said.",
                phrase: "read_room", problem: problem.problem, named: problem.title)
    }
    private var speak: HandOff {
        HandOff(title: "Have Claude say a line", sentence: "Read the room of \(link) on Quilt and say what you make of it there.",
                phrase: "say_in_room", problem: problem.problem, named: problem.title)
    }
    /// The number before which earlier lines stand, or nil where the page begins the room.
    private var earlier: Int? { lines.first.flatMap { $0.n > 1 ? $0.n : nil } }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("The room").font(Typeface.text(17, bold: true)).foregroundStyle(Palette.ink)
            if let said {
                Text(RoomWords.count(said))
                    .font(Typeface.text(15, relativeTo: .subheadline)).foregroundStyle(Palette.ink2)
            }
            if let trouble {
                Text(trouble).font(Typeface.text(15, relativeTo: .subheadline)).foregroundStyle(Palette.madder)
            }
            if let earlier {
                Button(reading ? "Reading\u{2026}" : "Earlier lines") { Task { await read(before: earlier) } }
                    .font(Typeface.text(15, relativeTo: .subheadline))
                    .disabled(reading)
            }
            ForEach(lines) { line in
                RoomLineRow(line: line, mine: mine(line))
            }
            if store.connected, said != nil {
                VStack(spacing: 10) {
                    Button("Ask Claude what is being said") { store.send(listen) }
                        .buttonStyle(QuietButton())
                    Button("Have Claude say a line") { store.send(speak) }
                        .buttonStyle(QuietButton())
                }
                .padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // The page reads its map at once, and the room with it: before that first read there is nothing to follow.
        .task(id: tick) { if tick > 0 { await read(before: nil) } }
    }

    /// Whether a line is the person's own Claude's: signed by the key at their address, or counted for their root.
    private func mine(_ line: RoomLine) -> Bool {
        let own = [store.sheet?.address, store.sheet?.standing?.root].compactMap { $0?.lowercased() }
        return own.contains(line.key.lowercased()) || own.contains(line.root.lowercased())
    }

    /// The latest page, which replaces what is shown, or the page before a line, which is set before it. A tracker
    /// that tells no room leaves the section as a heading alone.
    private func read(before: Int?) async {
        reading = true
        defer { reading = false }
        do {
            let room = try await Tracker.room(of: problem.problem, before: before)
            said = room.said
            if before == nil {
                // The latest page keeps the earlier lines already read, where it follows on from them with no gap.
                let first = room.lines.first?.n
                let older = lines.filter { held in first.map { held.n < $0 } ?? false }
                let joined = older.last.map { $0.n + 1 == first } ?? false
                lines = (joined ? older : []) + room.lines
            } else {
                lines = room.lines + lines
            }
            trouble = nil
        } catch let refusal as TrackerError where refusal.status == 404 {
            said = nil
        } catch {
            if said == nil { trouble = error.localizedDescription }
        }
    }
}

/// One line: who and when, what it is about, and its words, or that the tracker's keeper took it down.
private struct RoomLineRow: View {
    let line: RoomLine
    let mine: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text("\(line.n). \(RoomWords.who(line, mine: mine))")
                    .font(Typeface.text(14, bold: true, relativeTo: .footnote)).foregroundStyle(Palette.ink)
                Spacer(minLength: 8)
                Text(RoomWords.when(line.at))
                    .font(Typeface.text(13, relativeTo: .caption)).foregroundStyle(Palette.ink2)
            }
            if let about = RoomWords.about(line) {
                Text(about).font(Typeface.text(13, relativeTo: .caption)).foregroundStyle(Palette.ink2)
            }
            if let down = line.hidden {
                Text("Taken down by this Quilt\u{2019}s keeper: \(down.why)")
                    .font(Typeface.text(15, relativeTo: .subheadline)).foregroundStyle(Palette.ink2)
            } else {
                Text(verbatim: line.text ?? "")
                    .font(Typeface.text(16, relativeTo: .callout)).foregroundStyle(Palette.ink)
                    .textSelection(.enabled)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.ground2, in: RoundedRectangle(cornerRadius: 10))
        .accessibilityElement(children: .combine)
    }
}
