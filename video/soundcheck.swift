// soundcheck <audio.m4a> <video.mp4>: length, peak level, silences of 1.5 s or more, size, frame rate, audio tracks.
import AVFoundation
let a=CommandLine.arguments
let f=try! AVAudioFile(forReading:URL(fileURLWithPath:a[1]));let sr=f.processingFormat.sampleRate
let b=AVAudioPCMBuffer(pcmFormat:f.processingFormat,frameCapacity:AVAudioFrameCount(f.length))!;try! f.read(into:b)
let s=Array(UnsafeBufferPointer(start:b.floatChannelData![0],count:Int(b.frameLength)));let w=Int(sr/10)
print("seconds",Double(s.count)/sr,"peak",s.map{abs($0)}.max()!);var q=0
for i in stride(from:0,to:s.count-w,by:w){let m=s[i..<i+w].map{abs($0)}.max()!;if m<0.01{q+=1}else{if q>=15{print("quiet",Double(q)/10,"s until",Double(i)/sr)};q=0}}
let v=AVURLAsset(url:URL(fileURLWithPath:a[2]));let t=v.tracks(withMediaType:.video)[0]
print(t.naturalSize,t.nominalFrameRate,"fps",v.duration.seconds,"s, audio tracks",v.tracks(withMediaType:.audio).count,"playable",v.isPlayable)
