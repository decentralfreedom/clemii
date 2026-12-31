import ApplicationServices
import Foundation
import UniformTypeIdentifiers

/// A file or folder in a list, as Finder shows it. Pressing one opens it, the way a double click does.
/// What it is follows from its name and address alone. The file itself is never touched to find out.
nonisolated enum CoworkerItem {
    static let role = "AXClemiiItem"
    static let open = "AXOpen"
    enum Kind: String { case folder, file, other }

    /// Folders and plain documents open on their own. Everything else could run something, so it needs a yes.
    static func kind(name: String, isFolder: Bool) -> Kind {
        let ending = (name as NSString).pathExtension, type = ending.isEmpty ? nil : UTType(filenameExtension: ending)
        guard let type, !type.identifier.hasPrefix("dyn.") else { return isFolder ? .folder : .other }
        if [UTType.script, .sourceCode, .executable, .application, .html, .archive, .diskImage].contains(where: type.conforms) { return .other }
        return [UTType.image, .audiovisualContent, .pdf, .plainText, .rtf, .rtfd, .presentation, .spreadsheet, .commaSeparatedText, .epub].contains(where: type.conforms)
            || ["docx", "doc", "odt", "pages"].contains(ending.lowercased()) ? .file : .other
    }

    static func read(_ node: AXUIElement, name: String) -> Kind? {
        guard !name.isEmpty, let address = CoworkerAX.attribute(kAXURLAttribute, node) as? URL, address.isFileURL else { return nil }
        var actions: CFArray?
        guard AXUIElementCopyActionNames(node, &actions) == .success, (actions as? [String])?.contains(open) == true else { return nil }
        return kind(name: CoworkerAX.string(kAXFilenameAttribute, node) ?? name, isFolder: address.absoluteString.hasSuffix("/"))
    }

    /// "Open the Reports folder", when exactly one here is called that.
    static func named(in request: String, on page: CoworkerObservation) -> CoworkerObservation.Element? {
        guard let said = CoworkerInstantCommand.opening(request) else { return nil }
        let name = CoworkerInstantCommand.folded(said.replacingOccurrences(of: #"(?i)^(?:folder|file|ordner|datei)\s+|[\s-]+(?:folder|file|ordner|datei)$"#, with: "", options: .regularExpression))
        let items = page.elements.filter { $0.role == role }
        let exact = items.filter { CoworkerInstantCommand.folded($0.label) == name }
        return page.only(exact.isEmpty ? items.filter { CoworkerInstantCommand.folded(($0.label as NSString).deletingPathExtension) == name } : exact)
    }
}
