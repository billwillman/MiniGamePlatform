mergeInto(LibraryManager.library, {
  FlipAttach: function (name) {
    var target = UTF8ToString(name)
    window.FlipGame.attach(function (json) {
      SendMessage(target, 'OnFlipEvent', json)
    })
  },
  FlipScore: function (value) {
    window.FlipGame.setScore(value)
  },
  FlipRequest: function (id, payload) {
    window.FlipGame.request(id, UTF8ToString(payload))
  },
})
