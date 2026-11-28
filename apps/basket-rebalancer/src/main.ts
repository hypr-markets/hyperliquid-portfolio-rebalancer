import { runApp } from "@hypr/desktop/main/index.ts";
import pkg from "../package.json";
import { basketApp } from "./app.ts";

runApp(basketApp, { repo: pkg.repository, version: pkg.version, homepage: pkg.homepage });
