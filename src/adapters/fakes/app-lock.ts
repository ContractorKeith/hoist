import { SqliteAppLocks } from "../app-lock";
import { FakeStore } from "./store";

export class FakeAppLocks extends SqliteAppLocks {
  constructor() {
    super(new FakeStore());
  }
}
