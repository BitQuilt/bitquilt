// The pay as this app shows it, and the statement its root signs to be paid (docs/ext/QX-27.md, section 5;
// docs/PAYER.md, People). Where a tracker keeps the pay, the sheet at the person's address says what their root earned,
// in whole cents, and whether the payer has an address to bind a root at. A person is paid once their root is bound to
// them at the payer: "A person binds a root by signing a statement with its key." Where the tracker holds the key that
// is the root, the address signs it (`/mcp/<token>/payee`); where this phone holds the root, the phone signs it and
// posts it to the payer itself. Either way the payer answers its own link to Stripe's onboarding, which the person
// opens in a browser: who they are and how they are paid is between them and Stripe, and none of it comes here.
import Foundation

/// What a root earned, as the sheet gives it: every amount a whole number of cents.
struct Pay: Codable, Equatable {
    /// The root the pay is kept under.
    let root: String
    let earned: Int
    /// What squares still inside their window will earn once they settle.
    let pending: Int
    let paid: Int
    let held: Int
    /// Why the payer holds what it holds, in the tracker's client's words, and as the record's closed list names
    /// the reason, which this app says in its own words (Words.swift).
    let why: String?
    let reason: String?
    let due: Int
    /// Whether the tracker names an address for its payer, where a root is bound to a person.
    let binds: Bool
    /// Whether the key the tracker holds for the address is the root itself.
    let own: Bool
    /// The payer the tracker names, by its address, and where its routes are.
    let payer: String?
    let url: String?
}

/// What a binding answers: the payer's own link to Stripe's onboarding, and when the link ends.
struct Bound: Decodable, Equatable {
    let link: String
    let until: String

    /// The link as a page to open, or nil where the payer answered something that is not a web address.
    var page: URL? {
        guard let url = URL(string: link), let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
              url.host != nil else { return nil }
        return url
    }
}

enum Payee {
    /// The statement a root signs to be bound at a payer (PAYER.md, People): `{ payer, code, root, email }`, "signed by
    /// the root as `sig`", over its canonical JSON as the core signs an envelope. The email is left out for a root
    /// already bound, which then answers a new link.
    static func statement(payer: String, code: String, root: SigningKey, email: String?) throws -> Data {
        var fields: [String: JSON] = ["payer": .string(payer), "code": .string(code), "root": .string(root.address)]
        if let email, !email.isEmpty { fields["email"] = .string(email) }
        fields["sig"] = .string(try root.sign(JSON.object(fields).canonicalBytes))
        return Data(JSON.object(fields).canonicalBytes)
    }
}

enum Money {
    /// Whole cents as dollars: 123450 is "$1,234.50".
    static func dollars(_ cents: Int) -> String {
        let whole = (cents / 100).formatted(.number.grouping(.automatic).locale(Locale(identifier: "en_US")))
        return "$\(whole).\(String(format: "%02d", abs(cents % 100)))"
    }
}
