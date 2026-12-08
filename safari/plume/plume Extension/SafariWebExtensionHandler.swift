//
//  SafariWebExtensionHandler.swift
//  plume Extension
//
//  Part of plume. Derived from XClipper (https://github.com/zendegani/XClipper),
//  Copyright © 2026 Ali Zendegani. PolyForm Noncommercial License 1.0.0, see LICENSE.md.
//

import Foundation
import SafariServices
import os.log

// Safari has no downloads API, so the extension's background hands every file
// to this handler over browser.runtime.sendNativeMessage and it writes them
// under ~/Downloads (src/platform/safari-downloads.ts is the other end).
//
//   { op: "ping" }                                  → { ok, protocol }
//   { op: "write", path, data: base64 }             → { ok, path }   new file, name made unique
//   { op: "write", path, data: base64, append: 1 }  → { ok, path }   next chunk of that file
//   { op: "fetch", path, url }                      → { ok, path }   media straight from X's CDN
//
// `path` is relative to ~/Downloads and may contain subfolders. The answer's
// `path` is the name actually used, which later chunks must repeat.
class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {

    private static let protocolVersion = 1

    // Same list as ALLOWED_IMAGE_HOSTS in src/shared/media.ts.
    private static let mediaHosts: Set<String> = [
        "pbs.twimg.com",
        "video.twimg.com",
        "abs.twimg.com",
        "abs-0.twimg.com",
    ]

    private struct Failure: Error {
        let message: String
    }

    func beginRequest(with context: NSExtensionContext) {
        let request = context.inputItems.first as? NSExtensionItem
        let message = request?.userInfo?[SFExtensionMessageKey] as? [String: Any] ?? [:]

        handle(message) { reply in
            let response = NSExtensionItem()
            response.userInfo = [SFExtensionMessageKey: reply]
            context.completeRequest(returningItems: [response], completionHandler: nil)
        }
    }

    private func handle(_ message: [String: Any], reply: @escaping ([String: Any]) -> Void) {
        let fail: (String) -> Void = { text in
            os_log(.error, "plume native request failed: %{public}@", text)
            reply(["ok": false, "error": text])
        }

        do {
            switch message["op"] as? String {
            case "ping":
                reply(["ok": true, "protocol": Self.protocolVersion])

            case "write":
                guard let path = message["path"] as? String,
                      let encoded = message["data"] as? String,
                      let data = Data(base64Encoded: encoded) else {
                    throw Failure(message: "write needs a path and base64 data")
                }
                let append = (message["append"] as? Bool) ?? ((message["append"] as? Int ?? 0) != 0)
                reply(["ok": true, "path": try write(data, to: path, append: append)])

            case "fetch":
                guard let path = message["path"] as? String,
                      let raw = message["url"] as? String,
                      let url = URL(string: raw),
                      url.scheme == "https",
                      let host = url.host,
                      Self.mediaHosts.contains(host) else {
                    throw Failure(message: "fetch needs a path and an https twimg.com URL")
                }
                let target = try destination(for: path)
                URLSession.shared.downloadTask(with: url) { temp, response, error in
                    do {
                        guard let temp = temp, error == nil else {
                            throw Failure(message: error?.localizedDescription ?? "download failed")
                        }
                        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                            throw Failure(message: "media server answered \(http.statusCode)")
                        }
                        let final = try self.prepare(target)
                        try FileManager.default.moveItem(at: temp, to: final)
                        reply(["ok": true, "path": try self.relativePath(of: final)])
                    } catch let failure as Failure {
                        fail(failure.message)
                    } catch {
                        fail(error.localizedDescription)
                    }
                }.resume()

            default:
                throw Failure(message: "unknown op")
            }
        } catch let failure as Failure {
            fail(failure.message)
        } catch {
            fail(error.localizedDescription)
        }
    }

    // MARK: - Files

    private func downloadsFolder() throws -> URL {
        guard let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first else {
            throw Failure(message: "no Downloads folder")
        }
        return folder.resolvingSymlinksInPath()
    }

    // The background already sanitizes paths (sanitizeFilePath); this is the
    // second check, so that no message can write outside ~/Downloads.
    private func destination(for relative: String) throws -> URL {
        let parts = relative.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
        guard !parts.isEmpty,
              !parts.contains(where: { $0 == "." || $0 == ".." || $0.contains("\0") || $0.contains(":") }) else {
            throw Failure(message: "invalid path")
        }
        let root = try downloadsFolder()
        let target = parts.reduce(root) { $0.appendingPathComponent($1) }.standardizedFileURL
        guard target.path.hasPrefix(root.path + "/") else {
            throw Failure(message: "path leaves the Downloads folder")
        }
        return target
    }

    private func relativePath(of file: URL) throws -> String {
        String(file.path.dropFirst(try downloadsFolder().path.count + 1))
    }

    // Creates the parent folders and returns a name no existing file has:
    // "post.md", then "post (1).md", as a browser's own downloads do.
    private func prepare(_ target: URL) throws -> URL {
        let manager = FileManager.default
        try manager.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard manager.fileExists(atPath: target.path) else { return target }

        let folder = target.deletingLastPathComponent()
        let ext = target.pathExtension
        let base = target.deletingPathExtension().lastPathComponent
        for n in 1...9999 {
            let name = ext.isEmpty ? "\(base) (\(n))" : "\(base) (\(n)).\(ext)"
            let candidate = folder.appendingPathComponent(name)
            if !manager.fileExists(atPath: candidate.path) { return candidate }
        }
        throw Failure(message: "too many files with this name")
    }

    private func write(_ data: Data, to relative: String, append: Bool) throws -> String {
        let target = try destination(for: relative)
        if append {
            guard let handle = try? FileHandle(forWritingTo: target) else {
                throw Failure(message: "no file to append to")
            }
            defer { try? handle.close() }
            try handle.seekToEnd()
            try handle.write(contentsOf: data)
            return try relativePath(of: target)
        }
        let final = try prepare(target)
        try data.write(to: final, options: .withoutOverwriting)
        return try relativePath(of: final)
    }

}
