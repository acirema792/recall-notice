import AVFoundation
let a=CommandLine.arguments;let v=AVURLAsset(url:URL(fileURLWithPath:a[1])),s=AVURLAsset(url:URL(fileURLWithPath:a[2]));let c=AVMutableComposition()
let vt=c.addMutableTrack(withMediaType:.video,preferredTrackID:1)!,at=c.addMutableTrack(withMediaType:.audio,preferredTrackID:2)!
try! vt.insertTimeRange(CMTimeRange(start:.zero,duration:v.duration),of:v.tracks(withMediaType:.video)[0],at:.zero)
try! at.insertTimeRange(CMTimeRange(start:.zero,duration:CMTimeMinimum(v.duration,s.duration)),of:s.tracks(withMediaType:.audio)[0],at:.zero)
try? FileManager.default.removeItem(atPath:a[3]);let e=AVAssetExportSession(asset:c,presetName:AVAssetExportPresetPassthrough)!;e.outputURL=URL(fileURLWithPath:a[3]);e.outputFileType = .mp4;e.shouldOptimizeForNetworkUse=true
let q=DispatchSemaphore(value:0);e.exportAsynchronously{q.signal()};q.wait();print("mux",e.status.rawValue,e.error?.localizedDescription ?? "ok",v.duration.seconds,s.duration.seconds)
