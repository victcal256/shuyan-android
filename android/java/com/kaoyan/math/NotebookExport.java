package com.kaoyan.math;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.util.Base64;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.OutputStream;

/** Android Storage Access Framework for DOCX, and system print-to-PDF for original question layout. */
final class NotebookExport {
    private static final int CREATE_DOCUMENT = 7604;
    private static final int MAX_CHARS = 24 * 1024 * 1024;
    // Let the CSS @page margins control the layout; adding native margins here would double them.
    private static final int PAGE_MARGIN = 0;
    private static final int TOP_MARGIN = 0;
    private static final int BOTTOM_MARGIN = 0;
    private static final PrintAttributes.Margins NOTEBOOK_MARGINS = new PrintAttributes.Margins(PAGE_MARGIN, TOP_MARGIN, PAGE_MARGIN, BOTTOM_MARGIN);
    static final String WORD_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    interface Sink { void event(String token, String status); }
    private final Activity activity;
    private final Sink sink;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private volatile boolean disposed;
    private Pending pending;
    private WebView printing;
    private static final class Pending {
        final String id, name;
        File path;
        Pending(String id, String name) { this.id=id; this.name=name; }
    }
    NotebookExport(Activity a, Sink s) { activity=a; sink=s; }

    synchronized String start(final String id, final String format, String filename, final String data) {
        if (disposed || pending != null || printing != null || id == null || !id.matches("export-[0-9]{1,20}") || data == null || data.isEmpty()) return "invalid";
        if (!"word".equals(format) && !"pdf".equals(format)) return "invalid";
        if(data.length()>MAX_CHARS) return "large";
        String name = filename == null ? "notebook" : filename.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "-").trim();
        if(name.isEmpty()) name="notebook";
        if(name.length()>80) name=name.substring(0,80);
        final Pending p=new Pending(id,name);
        pending=p;
        new Thread(new Runnable(){ @Override public void run(){
            if("word".equals(format)) prepareWord(p,data); else preparePdf(p,data);
        }}, "notebook-export").start();
        return "ok";
    }
    private synchronized boolean current(Pending p) { return !disposed && pending==p; }
    private void finish(Pending p, String state) {
        synchronized(this){if(pending!=p) return; pending=null;}
        if(p.path!=null) p.path.delete();
        if(!disposed) sink.event(p.id,state);
    }
    private void prepareWord(final Pending p, String json) {
        try {
            p.path=File.createTempFile("notebook-", ".docx", activity.getCacheDir());
            writeDocx(p.path,json);
            activity.runOnUiThread(new Runnable(){ @Override public void run(){
                if(!current(p)){p.path.delete();return;}
                Intent create=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(WORD_MIME).putExtra(Intent.EXTRA_TITLE,p.name+".docx");
                try { activity.startActivityForResult(create,CREATE_DOCUMENT); }
                catch (RuntimeException e) { finish(p,"error"); }
            }});
        } catch(Exception e) { if(!current(p) && p.path!=null) p.path.delete(); else finish(p,"error"); }
    }
    boolean onActivityResult(int request, int result, Intent data) {
        if(request!=CREATE_DOCUMENT)return false;
        final Pending p;
        synchronized(this){p=pending;}
        if(p==null)return true;
        final Uri target=data==null?null:data.getData();
        if(result!=Activity.RESULT_OK || target==null || !"content".equals(target.getScheme())) {finish(p,"cancel");return true;}
        new Thread(new Runnable(){ @Override public void run(){
            String status="error";
            try (FileInputStream in=new FileInputStream(p.path); OutputStream out=activity.getContentResolver().openOutputStream(target,"wt")) {
                if(out==null) throw new IOException("Cannot open document");
                byte[] b=new byte[32768]; int n; while((n=in.read(b))!=-1)out.write(b,0,n);
                out.flush(); status="saved";
            } catch(Exception ignored) {status="error";}
            finish(p,status);
        }},"notebook-save").start();
        return true;
    }
    private void preparePdf(final Pending p, final String html) {
        // A second, script-free WebView keeps the reader and active quiz untouched.
        // Load HTML as data, not a file URL, so the view has no access to local files.
        activity.runOnUiThread(new Runnable(){ @Override public void run(){
            if(!current(p)) return;
            try {
                final WebView view=new WebView(activity);
                synchronized(NotebookExport.this){printing=view;}
                view.getSettings().setJavaScriptEnabled(false);
                view.getSettings().setTextZoom(100);
                view.getSettings().setAllowFileAccess(false);
                view.getSettings().setAllowContentAccess(false);
                view.getSettings().setBlockNetworkLoads(true);
                view.getSettings().setDefaultTextEncodingName("UTF-8");
                view.setWebViewClient(new WebViewClient(){
                    private boolean prepared;
                    @Override public boolean shouldOverrideUrlLoading(WebView v,String url){return true;}
                    @Override public void onPageFinished(WebView v,String url){
                        if(prepared || !current(p))return;
                        prepared=true;
                        handler.post(new Runnable(){ @Override public void run(){ print(p,view); }});
                    }
                });
                view.loadDataWithBaseURL(null,html,"text/html","UTF-8",null);
                handler.postDelayed(new Runnable(){ @Override public void run(){
                    if(current(p)){disposePrint(view);finish(p,"error");}
                }},25000);
            } catch(RuntimeException e){ disposePrint(printing); finish(p,"error"); }
        }});
    }
    private static PrintAttributes withPageMargins(PrintAttributes attrs) {
        if (attrs == null) return null;
        PrintAttributes.Margins m = attrs.getMinMargins();
        if (m != null && m.getLeftMils() >= PAGE_MARGIN && m.getTopMils() >= TOP_MARGIN
                && m.getRightMils() >= PAGE_MARGIN && m.getBottomMils() >= BOTTOM_MARGIN) return attrs;
        PrintAttributes.Builder b = new PrintAttributes.Builder().setMinMargins(m == null ? NOTEBOOK_MARGINS : new PrintAttributes.Margins(
                Math.max(m.getLeftMils(), PAGE_MARGIN), Math.max(m.getTopMils(), TOP_MARGIN),
                Math.max(m.getRightMils(), PAGE_MARGIN), Math.max(m.getBottomMils(), BOTTOM_MARGIN)));
        if (attrs.getMediaSize() != null) b.setMediaSize(attrs.getMediaSize());
        if (attrs.getResolution() != null) b.setResolution(attrs.getResolution());
        if (attrs.getColorMode() != 0) b.setColorMode(attrs.getColorMode());
        if (android.os.Build.VERSION.SDK_INT >= 23 && attrs.getDuplexMode() != 0) b.setDuplexMode(attrs.getDuplexMode());
        return b.build();
    }
    private void print(final Pending p, final WebView view){
        if(!current(p))return;
        try {
            PrintManager manager=(PrintManager)activity.getSystemService(Context.PRINT_SERVICE);
            final PrintDocumentAdapter delegate=view.createPrintDocumentAdapter(p.name);
            PrintDocumentAdapter adapter=new PrintDocumentAdapter(){
                @Override public void onStart(){delegate.onStart();}
                @Override public void onLayout(PrintAttributes old,PrintAttributes attrs,CancellationSignal cancel,LayoutResultCallback cb,Bundle extra){delegate.onLayout(withPageMargins(old),withPageMargins(attrs),cancel,cb,extra);}
                @Override public void onWrite(PageRange[] ranges,ParcelFileDescriptor fd,CancellationSignal cancel,WriteResultCallback cb){delegate.onWrite(ranges,fd,cancel,cb);}
                @Override public void onFinish(){try{delegate.onFinish();}finally{handler.post(new Runnable(){@Override public void run(){disposePrint(view);}});}}
            };
            if(manager==null || manager.print(p.name,adapter,new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).setMinMargins(NOTEBOOK_MARGINS).setColorMode(PrintAttributes.COLOR_MODE_COLOR).build())==null) throw new IllegalStateException("Print unavailable");
            // Android owns the PDF destination and may be cancelled after opening the dialog.
            finish(p,"print");
        } catch(RuntimeException e) {disposePrint(view);finish(p,"error");}
    }
    private void disposePrint(WebView view){
        if(view==null)return;
        synchronized(this){if(printing!=view)return;printing=null;}
        view.destroy();
    }
    void dispose(){
        final Pending p;
        synchronized(this){disposed=true;p=pending;pending=null;}
        handler.removeCallbacksAndMessages(null);
        disposePrint(printing);
        if(p!=null && p.path!=null)p.path.delete();
    }
    private static void writeDocx(File target,String payload)throws Exception{
        JSONObject data=new JSONObject(payload);
        JSONArray media=data.getJSONArray("media");
        if(media.length()>3000)throw new IOException("Too many images");
        java.util.List<NotebookDocx.Image> parts=new java.util.ArrayList<>();
        for(int i=0;i<media.length();i++){
            JSONObject m=media.getJSONObject(i);
            parts.add(new NotebookDocx.Image(m.getString("name"),m.getString("type"),Base64.decode(m.getString("data"),Base64.DEFAULT)));
        }
        NotebookDocx.write(target,data.getString("xml"),parts);
    }
}
