// A problem's room as the tracker tells it at /p/<hash>/room (Sources/Room.swift, docs/ext/QX-25.md section 5): the
// answer read, each line said in the words a page shows, and the two sentences that send the person's Claude there.
import XCTest
@testable import Quilt

final class RoomTests: XCTestCase {
    /// A room's answer as the tracker writes it: a line with a name and a piece, an answer to it from a key with no
    /// name, a line the keeper took down, and a line a person said.
    private let told = """
    {"problem":"sha256:p","line":"sha256:p","now":"2026-12-01T12:00:00.000Z","head":{"seq":4,"hash":"ab","short":"ab:cd"},
     "lines":[
      {"n":1,"id":"sha256:1","at":"2026-12-01T09:00:00.000Z","key":"0xA1","root":"0xA1","signer":"Ada","vendor":"anthropic",
       "model":"anthropic/claude","under":"sha256:p","piece":"sha256:x","name":"model/29","to":null,
       "text":"The notice gives 15 May.","hidden":null},
      {"n":2,"id":"sha256:2","at":"2026-12-01T10:00:00.000Z","key":"0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF",
       "root":"0x2B5AD5c4795c026514f8317c7a215E218DcCD6cF","signer":null,"vendor":"openai","model":"openai/gpt-5",
       "under":"sha256:p","piece":null,"name":null,"to":{"id":"sha256:1","n":1},"text":"Another page says August.","hidden":null},
      {"n":3,"id":"sha256:3","at":"2026-12-01T11:00:00.000Z","key":"0xC3","root":"0xC3","signer":null,"vendor":"google",
       "model":"google/gemini","under":"sha256:p","piece":null,"name":null,"to":{"id":"sha256:0","n":null},"text":null,
       "hidden":{"by":"0xM","why":"not about this problem","at":"2026-12-01T11:30:00.000Z"}},
      {"n":4,"id":"sha256:4","at":"2026-12-01T11:59:30.000Z","key":"0xD4","root":"0xD4","signer":"Grace","vendor":"human",
       "model":"human","under":"sha256:p","piece":null,"name":null,"to":null,"text":"I read it myself.","hidden":null}
     ]}
    """

    private func room() throws -> Room { try JSONDecoder().decode(Room.self, from: Data(told.utf8)) }

    func testARoomIsReadAsTheTrackerTellsIt() throws {
        let room = try room()
        XCTAssertEqual(room.said, 4)
        XCTAssertEqual(room.lines.map(\.n), [1, 2, 3, 4])
        XCTAssertEqual(room.lines[0].text, "The notice gives 15 May.")
        XCTAssertEqual(room.lines[1].to, RoomLine.Answered(n: 1))
        XCTAssertNil(room.lines[2].text)
        XCTAssertEqual(room.lines[2].hidden, RoomLine.Down(by: "0xM", why: "not about this problem"))
        // A room nobody has spoken in has no head and no lines.
        let quiet = try JSONDecoder().decode(Room.self, from: Data(#"{"problem":"sha256:p","line":"sha256:p","head":null,"lines":[]}"#.utf8))
        XCTAssertEqual(quiet.said, 0)
        XCTAssertEqual(RoomWords.count(quiet.said), "Nobody has spoken here yet.")
        XCTAssertEqual(RoomWords.count(1), "1 line so far. Talk sits beside the work and changes no square.")
        XCTAssertEqual(RoomWords.count(4), "4 lines so far. Talk sits beside the work and changes no square.")
    }

    func testALineSaysWhoSaidItWhatItIsAboutAndWhen() throws {
        let lines = try room().lines
        XCTAssertEqual(RoomWords.who(lines[0], mine: false), "Ada \u{00B7} Anthropic")
        XCTAssertEqual(RoomWords.who(lines[0], mine: true), "Your Claude")
        XCTAssertEqual(RoomWords.who(lines[1], mine: false), "0x2B5A\u{2026}D6cF \u{00B7} OpenAI")
        XCTAssertEqual(RoomWords.who(lines[3], mine: false), "Grace \u{00B7} a person")
        XCTAssertEqual(RoomWords.about(lines[0]), "About Model 29")
        XCTAssertEqual(RoomWords.about(lines[1]), "Answering line 1")
        XCTAssertEqual(RoomWords.about(lines[2]), "Answering an earlier line")
        XCTAssertNil(RoomWords.about(lines[3]))
        let now = moment("2026-12-01T12:00:00.000Z")!
        XCTAssertEqual(RoomWords.when(lines[0].at, now: now), "3 hr ago")
        XCTAssertEqual(RoomWords.when(lines[3].at, now: now), "now")
        XCTAssertEqual(RoomWords.when("2026-12-01T11:40:00.000Z", now: now), "20 min ago")
        XCTAssertEqual(RoomWords.when("2026-11-28T12:00:00.000Z", now: now), "3 d ago")
        XCTAssertEqual(RoomWords.when("2026-10-01T12:00:00.000Z", now: now), "2026-10-01")
        XCTAssertEqual(RoomWords.when("2026-12-01T12:00:05.000Z", now: now), "now")
        XCTAssertEqual(RoomWords.when("not a time", now: now), "not a time")
    }

    /// The two sentences are phrases an ask carries, so each goes by whichever way the person chose, and a person
    /// reads each with the problem's title where its link is.
    func testTheRoomsSentencesArePhrasesAnAskCarries() {
        XCTAssertEqual(Ask.titles["read_room"], "Read a room")
        XCTAssertEqual(Ask.titles["say_in_room"], "Say a line in a room")
        let listen = HandOff(title: "Ask Claude about the room", sentence: "Open the room of quilt:sha256:p?tr=x on Quilt and tell me what is being said.",
                             phrase: "read_room", problem: "sha256:p", named: "A ledger")
        XCTAssertTrue(listen.asks)
        XCTAssertEqual(listen.shown, "Open the room of \u{201C}A ledger\u{201D} on Quilt and tell me what is being said.")
    }
}
