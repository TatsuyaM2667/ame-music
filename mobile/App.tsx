import { requireNativeModule, requireNativeView } from "expo";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { BackHandler, type ViewProps } from "react-native";

const AmeView = requireNativeView<ViewProps>("Ame");
const ame = requireNativeModule<{ back(): Promise<void> }>("Ame");

/** The app is the site, shown by modules/ame, which also plays on without a window and draws the widgets. */
export default function App() {
  useEffect(() => {
    const listening = BackHandler.addEventListener("hardwareBackPress", () => {
      ame.back();
      return true;
    });
    return () => listening.remove();
  }, []);
  return (
    <>
      <StatusBar style="light" />
      <AmeView style={{ flex: 1, backgroundColor: "#212327" }} />
    </>
  );
}
