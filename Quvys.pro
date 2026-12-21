QT += widgets network
CONFIG += c++17 release
TARGET = Quvys
SOURCES += main.cpp audio.cpp
HEADERS += audio.h api.h vault.h
DEFINES += NOMINMAX
RESOURCES += resources.qrc
win32 {
 RC_ICONS = assets/quvys.ico
 LIBS += -ladvapi32 -lole32 -lwinmm -luuid
 msvc:QMAKE_CXXFLAGS += /utf-8 /bigobj
}
unix:!macx { LIBS += -ldl -lpthread }
macx {
 ICON = assets/quvys.icns
 LIBS += -framework CoreAudio -framework AudioToolbox -framework CoreFoundation -framework Security
}
