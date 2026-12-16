// Výkaz v telefonu: společné jádro + mapový podklad z Apple Maps.
import DochazkaNative from '../modules/dochazka-native/src/DochazkaNative';
import { setMapSnapshotProvider } from '../packages/core/report';

setMapSnapshotProvider((routes, width, height) => DochazkaNative.mapSnapshot(routes, [], [], width, height));

export * from '../packages/core/report';
