import QtQuick
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui as Ui

// City search input. Qt 6.11/6.12 editable TextFields read the whole clipboard
// on every clipboard change, and middle-click pastes the primary selection
// synchronously; a large foreign offer can stall the shared shell. A TextEdit
// does not subscribe to clipboard changes, so it edits natively here, while
// paste goes through wl-paste in a separate process bounded by both bytes and
// time. Middle-click and drops are refused.
FocusScope {
  id: root

  property string text: ""
  property string placeholderText: ""
  property int maximumLength: 128
  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family
  property bool selectByMouse: true

  readonly property int pasteByteLimit: 32768
  property var pasteTarget: null
  property bool selectAllPending: false

  signal accepted()
  signal cancelled()
  signal moveUp()
  signal moveDown()

  implicitWidth: Style.space(190)
  implicitHeight: input.item ? input.item.implicitHeight : Style.space(30)

  function selectAll() {
    if (input.item) input.item.selectAll()
    else selectAllPending = true
  }

  function focusEditor() {
    if (!input.item) return
    if (selectAllPending) {
      input.item.selectAll()
      selectAllPending = false
    }
    input.item.forceActiveFocus()
  }

  onVisibleChanged: {
    input.active = visible
    if (visible) {
      Qt.callLater(focusEditor)
    } else {
      root.pasteTarget = null
      clipboardReader.running = false
    }
  }
  Component.onCompleted: input.active = visible

  function utf8Length(value) {
    return unescape(encodeURIComponent(value)).length
  }

  function insertText(field, typed) {
    var start = field.selectionStart
    var end = field.selectionEnd
    if (root.text.length - (end - start) + typed.length > root.maximumLength) return false
    if (end > start) field.remove(start, end)
    field.insert(start, typed)
    return true
  }

  function paste(field) {
    if (clipboardReader.running) return
    root.pasteTarget = field
    clipboardReader.body = ""
    clipboardReader.tooLarge = false
    clipboardReader.running = true
  }

  function finishPaste() {
    var field = root.pasteTarget
    root.pasteTarget = null
    if (!field || clipboardReader.tooLarge || clipboardReader.body === "") return
    insertText(field, clipboardReader.body.replace(/[\r\n]+/g, " "))
  }

  function handleKey(field, event) {
    if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
      root.accepted()
      event.accepted = true
    } else if (event.key === Qt.Key_Escape) {
      root.cancelled()
      event.accepted = true
    } else if (event.key === Qt.Key_Up) {
      root.moveUp()
      event.accepted = true
    } else if (event.key === Qt.Key_Down) {
      root.moveDown()
      event.accepted = true
    } else if (event.matches(StandardKey.Paste)) {
      paste(field)
      event.accepted = true
    } else if (event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab) {
      event.accepted = true
    }
  }

  Process {
    id: clipboardReader

    property string body: ""
    property bool tooLarge: false

    // Fixed command, no user input. timeout bounds the reader's duration and
    // head bounds its bytes; one byte over the limit refuses the paste rather
    // than silently truncating it.
    command: ["sh", "-c", "timeout -s KILL 2 wl-paste --no-newline --type text 2>/dev/null | head -c " + (root.pasteByteLimit + 1)]
    stdout: SplitParser {
      splitMarker: ""
      onRead: function(data) {
        if (clipboardReader.tooLarge) return
        if (root.utf8Length(clipboardReader.body) + root.utf8Length(data) > root.pasteByteLimit) {
          clipboardReader.tooLarge = true
          clipboardReader.body = ""
        } else {
          clipboardReader.body += data
        }
      }
    }
    onRunningChanged: if (!running) root.finishPaste()
  }

  Loader {
    id: input
    anchors.fill: parent
    active: false
    sourceComponent: editorComponent
  }

  Component {
    id: editorComponent

    FocusScope {
      id: box

      readonly property var spec: Border.controlSpec(edit.activeFocus ? "focus" : hover.hovered ? "hover-cursor" : "normal", root.foreground, Commons.Color.accent)
      readonly property real padX: Style.spacing.controlPaddingX
      readonly property real padY: Style.spacing.inputPaddingY
      property real scrollX: 0

      focus: true
      implicitWidth: Style.space(190)
      implicitHeight: Math.ceil(edit.implicitHeight) + padY * 2 + Border.top(spec) + Border.bottom(spec)

      Ui.BorderSurface {
        anchors.fill: parent
        color: Style.controlFill(edit.activeFocus, hover.hovered, root.foreground, Commons.Color.accent)
        borderSpec: box.spec
        radius: Style.cornerRadius
      }

      HoverHandler {
        id: hover
        cursorShape: Qt.IBeamCursor
      }

      // Clicks in the padding still focus the text.
      MouseArea {
        anchors.fill: parent
        onPressed: edit.forceActiveFocus()
      }

      Item {
        id: viewport
        anchors.fill: parent
        anchors.leftMargin: box.padX + Border.left(box.spec)
        anchors.rightMargin: box.padX + Border.right(box.spec)
        clip: true

        Text {
          textFormat: Text.PlainText
          anchors.verticalCenter: parent.verticalCenter
          width: parent.width
          visible: edit.text === "" && edit.preeditText === ""
          text: root.placeholderText
          color: Qt.darker(root.foreground, 1.6)
          font.family: root.fontFamily
          font.pixelSize: Style.font.body
          elide: Text.ElideRight
        }

        TextEdit {
          id: edit
          property bool syncing: false

          x: -box.scrollX
          anchors.verticalCenter: parent.verticalCenter
          width: Math.max(viewport.width, implicitWidth)
          focus: true
          activeFocusOnTab: true
          wrapMode: TextEdit.NoWrap
          textFormat: TextEdit.PlainText
          selectByMouse: root.selectByMouse
          persistentSelection: false
          color: root.foreground
          selectionColor: Style.selectionFillFor(root.foreground, Commons.Color.accent)
          selectedTextColor: root.foreground
          font.family: root.fontFamily
          font.pixelSize: Style.font.body
          Accessible.name: root.placeholderText

          function load(value) {
            syncing = true
            text = value
            cursorPosition = length
            syncing = false
          }

          Component.onCompleted: load(root.text)
          onTextChanged: {
            if (syncing) return
            if (text.length > root.maximumLength) {
              remove(root.maximumLength, text.length)
              return
            }
            root.text = text
          }
          // Keep the caret in view as the line scrolls under it.
          onCursorRectangleChanged: {
            var x = cursorRectangle.x
            if (x - box.scrollX > viewport.width - cursorRectangle.width)
              box.scrollX = x - viewport.width + cursorRectangle.width
            else if (x < box.scrollX)
              box.scrollX = x
            box.scrollX = Math.max(0, Math.min(box.scrollX, contentWidth + cursorRectangle.width - viewport.width))
          }
          Keys.onPressed: function(event) { root.handleKey(edit, event) }
        }

        // Middle-click would paste the primary selection, and a drop would
        // insert foreign text, both read in-process without a limit.
        MouseArea {
          anchors.fill: parent
          acceptedButtons: Qt.MiddleButton
          onPressed: edit.forceActiveFocus()
        }
        DropArea {
          anchors.fill: parent
        }
      }

      Connections {
        target: root
        function onTextChanged() { if (edit.text !== root.text) edit.load(root.text) }
      }

      function selectAll() { edit.selectAll() }
    }
  }
}
