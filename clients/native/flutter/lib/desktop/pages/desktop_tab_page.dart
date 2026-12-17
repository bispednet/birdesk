import '../../birdesk/address_book_page.dart';
import '../../birdesk/birdesk_i18n.dart';
import '../../birdesk/bisped_ui.dart';
import '../../birdesk/management_page.dart';
import '../../birdesk/manual.dart';
import 'package:flutter/material.dart';
import 'package:flutter_hbb/common.dart';
import 'package:flutter_hbb/consts.dart';
import 'package:flutter_hbb/desktop/pages/desktop_home_page.dart';
import 'package:flutter_hbb/desktop/pages/desktop_setting_page.dart';
import 'package:flutter_hbb/desktop/widgets/tabbar_widget.dart';
import 'package:flutter_hbb/models/platform_model.dart';
import 'package:flutter_hbb/models/state_model.dart';
import 'package:get/get.dart';
import 'package:window_manager/window_manager.dart';
// import 'package:flutter/services.dart';

import '../../common/shared_state.dart';

const String _kTabLabelBirdeskAddressBook = 'Rubrica';

class DesktopTabPage extends StatefulWidget {
  const DesktopTabPage({Key? key}) : super(key: key);

  @override
  State<DesktopTabPage> createState() => _DesktopTabPageState();

  static bool get _isLite =>
      bind.mainGetCommonSync(key: 'birdesk-edition') == 'lite';

  static ManualTopic manualTopic() => ManualTarget.resolve(() {
        if (Get.isRegistered<DesktopTabController>()) {
          final state = Get.find<DesktopTabController>().state.value;
          if (state.selected >= 0 && state.selected < state.tabs.length) {
            switch (state.selectedTabInfo.key) {
              case _kTabLabelBirdeskAddressBook:
                return ManualTopic.contacts;
              case kTabLabelSettingPage:
                return DesktopSettingPage.manualTopic;
            }
          }
        }
        if (_isLite) return ManualTopic.lite;
        final peers = gFFI.peerTabModel;
        return ManualTopic.workstation(peers.currentTab,
            hasPeers: peers.currentTabCachedPeers.isNotEmpty);
      });

  static void onAddAddressBook() {
    try {
      DesktopTabController tabController = Get.find<DesktopTabController>();
      tabController.add(TabInfo(
          key: _kTabLabelBirdeskAddressBook,
          label: BirdeskI18n.tr('Rubrica', 'Address Book'),
          selectedIcon: Icons.contacts_rounded,
          unselectedIcon: Icons.contacts_outlined,
          page: const BirdeskAddressBookPage(
            key: ValueKey(_kTabLabelBirdeskAddressBook),
          )));
    } catch (e) {
      debugPrintStack(label: '$e');
    }
  }

  static void onAddSetting(
      {SettingsTabKey initialPage = SettingsTabKey.general}) {
    try {
      DesktopTabController tabController = Get.find<DesktopTabController>();
      tabController.add(TabInfo(
          key: kTabLabelSettingPage,
          label: kTabLabelSettingPage,
          selectedIcon: Icons.build_sharp,
          unselectedIcon: Icons.build_outlined,
          page: DesktopSettingPage(
            key: const ValueKey(kTabLabelSettingPage),
            initialTabkey: initialPage,
          )));
    } catch (e) {
      debugPrintStack(label: '$e');
    }
  }
}

class _DesktopTabPageState extends State<DesktopTabPage> {
  final tabController = DesktopTabController(tabType: DesktopTabType.main);

  _DesktopTabPageState() {
    RemoteCountState.init();
    Get.put<DesktopTabController>(tabController);
    tabController.add(TabInfo(
        key: kTabLabelHomePage,
        label: kTabLabelHomePage,
        selectedIcon: Icons.home_sharp,
        unselectedIcon: Icons.home_outlined,
        closable: false,
        page: DesktopHomePage(
          key: const ValueKey(kTabLabelHomePage),
        )));
    if (bind.isIncomingOnly()) {
      tabController.onSelected = (key) {
        if (key == kTabLabelHomePage) {
          windowManager.setSize(getIncomingOnlyHomeSize());
          setResizable(false);
        } else {
          windowManager.setSize(getIncomingOnlySettingsSize());
          setResizable(true);
        }
      };
    }
  }

  @override
  void initState() {
    super.initState();
    // HardwareKeyboard.instance.addHandler(_handleKeyEvent);
  }

  /*
  bool _handleKeyEvent(KeyEvent event) {
    if (!mouseIn && event is KeyDownEvent) {
      print('key down: ${event.logicalKey}');
      shouldBeBlocked(_block, canBeBlocked);
    }
    return false; // allow it to propagate
  }
  */

  @override
  void dispose() {
    // HardwareKeyboard.instance.removeHandler(_handleKeyEvent);
    Get.delete<DesktopTabController>();

    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tabWidget = Container(
        child: Scaffold(
            backgroundColor: Theme.of(context).colorScheme.background,
            body: DesktopTab(
              controller: tabController,
              tail: Builder(builder: (context) {
                final p = BispedPalette.of(context);
                return Row(mainAxisSize: MainAxisSize.min, children: [
                  if (!bind.isIncomingOnly())
                    Padding(
                      padding: const EdgeInsets.only(right: 6),
                      child: Tooltip(
                        message: BirdeskI18n.tr(
                          'Apri Rubrica centralizzata',
                          'Open Centralized Address Book',
                        ),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(6),
                          onTap: DesktopTabPage.onAddAddressBook,
                          child: Container(
                            height: 28,
                            padding: const EdgeInsets.symmetric(horizontal: 10),
                            decoration: BoxDecoration(
                              color: p.surface,
                              borderRadius: BorderRadius.circular(6),
                              border: Border.all(color: p.border),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(Icons.contacts_outlined,
                                    size: 14, color: p.red),
                                const SizedBox(width: 6),
                                Text(
                                  BirdeskI18n.tr('Rubrica', 'Address Book'),
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w700,
                                    color: p.text,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                  if (!bind.isIncomingOnly())
                    Padding(
                      padding: const EdgeInsets.only(right: 6),
                      child: Tooltip(
                        message: BirdeskI18n.tr(
                          'Apri gestionale SmartAssist',
                          'Open SmartAssist Workspace',
                        ),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(6),
                          onTap: () => openBirdeskManagement(context),
                          child: Container(
                            height: 28,
                            padding: const EdgeInsets.symmetric(horizontal: 10),
                            decoration: BoxDecoration(
                              color: p.surface,
                              borderRadius: BorderRadius.circular(6),
                              border: Border.all(color: p.border),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(Icons.workspaces_outline,
                                    size: 14, color: p.red),
                                const SizedBox(width: 6),
                                Text(
                                  'SmartAssist',
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w700,
                                    color: p.text,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                  BirdeskHelpMenu(
                    lite: DesktopTabPage._isLite,
                    current: DesktopTabPage.manualTopic,
                    english: BirdeskI18n.isEnglish,
                    onOpen: (topic) => topic.open(),
                  ),
                  const Padding(
                    padding: EdgeInsets.only(right: 6),
                    child: BispedLangToggleButton(showLabel: true),
                  ),
                  const Padding(
                    padding: EdgeInsets.only(right: 4),
                    child: BispedThemeToggleButton(showLabel: false),
                  ),
                  Offstage(
                    offstage:
                        bind.isIncomingOnly() || bind.isDisableSettings(),
                    child: ActionIcon(
                      message: 'Settings',
                      icon: IconFont.menu,
                      onTap: DesktopTabPage.onAddSetting,
                      isClose: false,
                    ),
                  ),
                ]);
              }),
            )));
    return isMacOS || kUseCompatibleUiMode
        ? tabWidget
        : Obx(
            () => DragToResizeArea(
              resizeEdgeSize: stateGlobal.resizeEdgeSize.value,
              enableResizeEdges: windowManagerEnableResizeEdges,
              child: tabWidget,
            ),
          );
  }
}
