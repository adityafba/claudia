import Foundation
import Testing
@testable import ClaudiaKit

@Test func prerequisiteStatusIsPlainIndonesian() throws {
    let json = #"{"id":"homebrew","name":"Pemasang perlengkapan","purpose":"menyiapkan alat","required":true,"ready":false,"ownerAction":"Masukkan kata sandi sendiri","commands":[["/bin/bash","-c","fixed"]]}"#
    var item = try JSONDecoder().decode(Prerequisite.self, from: Data(json.utf8))
    #expect(item.status == "Perlu tindakanmu")
    item.ready = true
    #expect(item.status == "✓ Siap")
}

@Test func prerequisiteProgressSupportsLiveStates() throws {
    for (state, label) in [("installing", "Sedang dipasang…"), ("action", "Perlu tindakanmu"), ("ready", "✓ Siap")] {
        let json = "{\"id\":\"claude\",\"name\":\"Claude Code\",\"state\":\"\(state)\",\"detail\":\"aman\"}"
        let event = try JSONDecoder().decode(PrerequisiteProgress.self, from: Data(json.utf8))
        #expect(event.label == label)
    }
}
