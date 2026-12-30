// Software on purpose, for reading the pictures and for writing the film: the video chip stalls at 1-2 pictures a second.
// A picture that stands still is stored every two seconds, not thirty times a second.
// join OUT/list.json (pictures and how many frames each one stays) into a 1080p, 30 fps H.264 film.   join <OUT> <film.mp4> [max frames]
import AVFoundation
import AppKit
import VideoToolbox
let a = CommandLine.arguments, dir = a[1], url = URL(fileURLWithPath: a[2]), cap = a.count > 3 ? Int(a[3])! : Int.max
try? FileManager.default.removeItem(at: url)
let list = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: dir + "/list.json"))) as! [[Any]]
let w = try AVAssetWriter(outputURL: url, fileType: .mp4)
let i = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 1920, AVVideoHeightKey: 1080, AVVideoEncoderSpecificationKey: [kVTVideoEncoderSpecification_EnableHardwareAcceleratedVideoEncoder as String: false], AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 5_000_000, AVVideoMaxKeyFrameIntervalKey: 90]])
i.expectsMediaDataInRealTime = false
let ad = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: i, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: 1920, kCVPixelBufferHeightKey as String: 1080])
w.add(i); guard w.startWriting() else { fatalError("\(w.error!)") }; w.startSession(atSourceTime: .zero)
var f = 0, n = 0; let t0 = Date()
outer: for e in list { try autoreleasepool {
  let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: dir + "/" + (e[0] as! String)) as CFURL, nil)!, im = CGImageSourceCreateImageAtIndex(src, 0, ["kCGImageSourceUseHardwareAcceleration": false] as CFDictionary)!
  guard im.width == 1920, im.height == 1080 else { fatalError("wrong size \(e[0])") }
  var pb: CVPixelBuffer?; CVPixelBufferPoolCreatePixelBuffer(nil, ad.pixelBufferPool!, &pb); CVPixelBufferLockBaseAddress(pb!, [])
  let c = CGContext(data: CVPixelBufferGetBaseAddress(pb!), width: 1920, height: 1080, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(pb!), space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
  c.draw(im, in: CGRect(x: 0, y: 0, width: 1920, height: 1080)); CVPixelBufferUnlockBaseAddress(pb!, [])
  for k in 0..<(e[1] as! Int) where f < cap { if k % 60 != 0 { f += 1; continue }; n += 1; while !i.isReadyForMoreMediaData { usleep(2000) }; if !ad.append(pb!, withPresentationTime: CMTime(value: CMTimeValue(f), timescale: 30)) { fatalError("\(w.error!)") }; f += 1 } }
  if f >= cap { break outer } }
i.markAsFinished(); w.endSession(atSourceTime: CMTime(value: CMTimeValue(f), timescale: 30)); let s = DispatchSemaphore(value: 0); w.finishWriting { s.signal() }; s.wait()
guard w.status == .completed else { fatalError("\(w.error!)") }; print("\(f) frames (\(n) stored) in \(Int(Date().timeIntervalSince(t0))) s")
