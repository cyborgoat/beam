#import <AppKit/AppKit.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <CoreVideo/CoreVideo.h>

// Coordinates for NSWindow are points from bottom left. Frame buffers and
// selections use backing pixels from top left.
int beam_displays(uint32_t *out, int limit) {
    int count=0;
    for (NSScreen *screen in NSScreen.screens) {
        if(count==limit) break;
        CGRect rect = [screen convertRectToBacking:screen.frame];
        out[0]=[screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue];
        out[1]=rect.size.width; out[2]=rect.size.height;
        out[3]=NSPointInRect(NSEvent.mouseLocation,screen.frame);
        out+=4; count++;
    }
    return count;
}

bool beam_place(void *native,uint32_t display,int mode) {
    NSWindow *window=(__bridge NSWindow *)native;
    for (NSScreen *screen in NSScreen.screens) {
        if([screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue]!=display)continue;
        NSRect rect=screen.frame;
        if(mode){
            CGFloat w=MIN(mode==1?228:mode==2?640:464,screen.visibleFrame.size.width);
            CGFloat h=MIN(mode==1?58:mode==3?84:mode==4?326:476,screen.visibleFrame.size.height);
            NSRect work=screen.visibleFrame;
            CGFloat top=mode==1?NSMaxY(work)-14:mode>=3?NSMidY(work)+42:NSMidY(work)+h/2;
            rect=NSMakeRect(NSMidX(work)-w/2,MAX(NSMinY(work),top-h),w,h);
        }
        window.level=NSStatusWindowLevel+2;
        [window setFrame:rect display:YES];
        return true;
    }
    return false;
}

API_AVAILABLE(macos(12.3))
@interface BeamStream : NSObject<SCStreamOutput,SCStreamDelegate>
@property(atomic,strong) SCStream *stream;
@property(nonatomic,strong) id latest;
@property(atomic,assign) BOOL failed;
@end
@implementation BeamStream
- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error { self.failed=YES; }
- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
    if(type!=SCStreamOutputTypeScreen || !CMSampleBufferIsValid(sample))return;
    NSArray *attachments=(__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(sample,false);
    if([attachments.firstObject[SCStreamFrameInfoStatus] integerValue]!=SCFrameStatusComplete)return;
    CVPixelBufferRef pixel=CMSampleBufferGetImageBuffer(sample);
    if(pixel) @synchronized(self){ self.latest=(__bridge id)pixel; }
}
@end

// Called on the encoder thread. Never block AppKit while awaiting permission.
void *beam_start(uint32_t display,uint32_t exclude,uint32_t width,uint32_t height,int fps,bool cursor){
    @autoreleasepool {
        if(@available(macOS 12.3,*)){
            if(!CGPreflightScreenCaptureAccess() && !CGRequestScreenCaptureAccess()) return NULL;
            BeamStream *sink=[BeamStream new];
            dispatch_semaphore_t ready=dispatch_semaphore_create(0);
            [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:NO completionHandler:^(SCShareableContent *items,NSError *err){
                if(err || sink.failed){sink.failed=YES;dispatch_semaphore_signal(ready);return;}
                SCDisplay *target=nil;
                for(SCDisplay *d in items.displays) if(d.displayID==display)target=d;
                NSMutableArray *hidden=[NSMutableArray array];
                for(SCWindow *w in items.windows) if(w.windowID==exclude)[hidden addObject:w];
                if(!target || (fps>1 && !hidden.count)){sink.failed=YES; dispatch_semaphore_signal(ready);return;}
                SCContentFilter *filter=[[SCContentFilter alloc] initWithDisplay:target excludingWindows:hidden];
                SCStreamConfiguration *config=[SCStreamConfiguration new];
                config.width=width;config.height=height;config.showsCursor=cursor;
                config.pixelFormat=kCVPixelFormatType_32BGRA;
                config.minimumFrameInterval=CMTimeMake(1,fps);
                config.queueDepth=4;
                sink.stream=[[SCStream alloc] initWithFilter:filter configuration:config delegate:sink];
                NSError *error=nil;
                if(![sink.stream addStreamOutput:sink type:SCStreamOutputTypeScreen sampleHandlerQueue:dispatch_queue_create("beam.frames",DISPATCH_QUEUE_SERIAL) error:&error]){
                    sink.failed=YES; dispatch_semaphore_signal(ready);return;
                }
                [sink.stream startCaptureWithCompletionHandler:^(NSError *error){
                    if(error)sink.failed=YES;
                    if(sink.failed)[sink.stream stopCaptureWithCompletionHandler:nil];
                    dispatch_semaphore_signal(ready);
                }];
            }];
            if(dispatch_semaphore_wait(ready,dispatch_time(DISPATCH_TIME_NOW,15*NSEC_PER_SEC)) || sink.failed){
                sink.failed=YES;
                [sink.stream stopCaptureWithCompletionHandler:nil];return NULL;
            }
            return (__bridge_retained void *)sink;
        }
        return NULL;
    }
}
int beam_pixels(void *handle, unsigned char *dst, uint32_t x,uint32_t y,uint32_t w,uint32_t h) {
    @autoreleasepool {
        if(@available(macOS 12.3,*)){
            BeamStream *sink=(__bridge BeamStream *)handle;
            if(sink.failed)return -1;
            @synchronized(sink){
                CVPixelBufferRef buf=(__bridge CVPixelBufferRef)sink.latest;
                if(!buf)return 0;
                if(CVPixelBufferGetWidth(buf)<x+w || CVPixelBufferGetHeight(buf)<y+h ||
                    CVPixelBufferLockBaseAddress(buf,kCVPixelBufferLock_ReadOnly)!=kCVReturnSuccess)return -1;
                size_t stride=CVPixelBufferGetBytesPerRow(buf);
                const unsigned char *base=CVPixelBufferGetBaseAddress(buf);
                for(uint32_t i=0;i<h;i++)memcpy(dst+(size_t)i*w*4,base+(i+y)*stride+x*4,w*4);
                CVPixelBufferUnlockBaseAddress(buf,kCVPixelBufferLock_ReadOnly);
                return 1;
            }
        }
        return -1;
    }
}
void beam_finish(void *handle) {
    if(@available(macOS 12.3,*)){
        BeamStream *sink=(__bridge_transfer BeamStream *)handle;
        [sink.stream stopCaptureWithCompletionHandler:nil];
    }
}
long beam_copy(const void *bytes,size_t size,const char *file){
    NSPasteboard *board=NSPasteboard.generalPasteboard;
    NSPasteboardItem *item=[NSPasteboardItem new];
    if(![item setData:[NSData dataWithBytes:bytes length:size] forType:file?@"com.compuserve.gif":NSPasteboardTypePNG])return -1;
    if(file){
        NSURL *url=[NSURL fileURLWithPath:[NSString stringWithUTF8String:file]];
        [item setString:url.absoluteString forType:NSPasteboardTypeFileURL];
    }
    [board clearContents];
    return [board writeObjects:@[item]]?board.changeCount:-1;
}
long beam_sequence(void) { @autoreleasepool {return NSPasteboard.generalPasteboard.changeCount;} }
uint32_t beam_window(void *ptr){ return [(__bridge NSWindow *)ptr windowNumber]; }
