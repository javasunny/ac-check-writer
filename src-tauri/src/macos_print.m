#import <AppKit/AppKit.h>
#import <PDFKit/PDFKit.h>
#include <stddef.h>
#include <stdint.h>

int macos_print_pdf_bytes(const uint8_t *bytes, size_t len, void *ns_window_ptr) {
  @autoreleasepool {
    if (bytes == NULL || len == 0) {
      return 1;
    }

    NSData *data = [NSData dataWithBytes:bytes length:len];
    PDFDocument *doc = [[PDFDocument alloc] initWithData:data];
    if (doc == nil) {
      return 2;
    }

    NSPrintInfo *printInfo = [[NSPrintInfo sharedPrintInfo] copy];
    printInfo.topMargin = 0.0;
    printInfo.bottomMargin = 0.0;
    printInfo.leftMargin = 0.0;
    printInfo.rightMargin = 0.0;
    printInfo.scalingFactor = 1.0;
    printInfo.horizontallyCentered = YES;
    printInfo.verticallyCentered = YES;

    NSPrintOperation *op =
        [doc printOperationForPrintInfo:printInfo
                            scalingMode:kPDFPrintPageScaleNone
                             autoRotate:YES];
    if (op == nil) {
      return 3;
    }

    [op setShowsPrintPanel:YES];
    [op setShowsProgressPanel:YES];

    NSWindow *window = (__bridge NSWindow *)ns_window_ptr;
    if (window != nil) {
      [op runOperationModalForWindow:window
                             delegate:nil
                       didRunSelector:NULL
                          contextInfo:NULL];
    } else {
      [op runOperation];
    }

    return 0;
  }
}
