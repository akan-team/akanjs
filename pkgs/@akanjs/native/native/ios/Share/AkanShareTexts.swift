import Foundation

/// The sheet's own words, in the languages the framework speaks; every other one reads English.
struct AkanShareTexts {
    let app: String
    let saving: String
    let saved: String
    let goOn: String
    let tap: String
    let left: String
    let notTaken: String
    let failed: String
    let cancel: String
    let done: String

    static var own: AkanShareTexts {
        let app = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? ""
        return Bundle.main.preferredLocalizations.first?.hasPrefix("ko") == true
            ? AkanShareTexts(
                app: app, saving: "저장하는 중", saved: "저장했습니다", goOn: "\(app) 앱을 열어 이어서 하세요.", tap: "눌러서 \(app) 앱에서 이어서 하세요.",
                left: "받지 못한 항목:", notTaken: "\(app) 앱이 받을 수 없는 항목입니다.", failed: "저장하지 못했습니다.", cancel: "취소", done: "완료"
            )
            : AkanShareTexts(
                app: app, saving: "Saving", saved: "Saved", goOn: "Open \(app) to go on.", tap: "Tap to go on in \(app).",
                left: "Left out:", notTaken: "\(app) does not take this.", failed: "This could not be saved.", cancel: "Cancel", done: "Done"
            )
    }
}
