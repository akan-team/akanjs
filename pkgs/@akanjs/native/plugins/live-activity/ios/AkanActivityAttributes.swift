import ActivityKit

//? The widget extension compiles an identical copy (native/ios/Widgets): ActivityKit matches the two by the type's
//? name, which a push-to-start names as "attributes-type". `data` is the activity's JSON object as text.
struct AkanActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var data: String
    }

    var kind: String
}
