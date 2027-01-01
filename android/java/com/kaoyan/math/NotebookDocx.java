package com.kaoyan.math;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Platform-independent Office Open XML packaging used by Android export. */
final class NotebookDocx {
    private static final String RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
    private static final String OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
    static final class Image {
        final String name, type;
        final byte[] bytes;
        Image(String name,String type,byte[] bytes){this.name=name;this.type=type;this.bytes=bytes;}
    }
    private static void put(ZipOutputStream out,String path,byte[] data)throws IOException{
        out.putNextEntry(new ZipEntry(path));out.write(data);out.closeEntry();
    }
    private static void put(ZipOutputStream out,String path,String data)throws IOException{put(out,path,data.getBytes(StandardCharsets.UTF_8));}
    static void write(File target,String document,List<Image> media)throws IOException{
        if(!document.contains("<w:document") || media.size()>3000)throw new IOException("Invalid document");
        String types="<?xml version=\"1.0\" encoding=\"UTF-8\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>";
        StringBuilder images=new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\""+RELS+"\">");
        Set<String> extensions=new HashSet<>(),names=new HashSet<>();
        try(ZipOutputStream out=new ZipOutputStream(new FileOutputStream(target))){
            for(int i=0;i<media.size();i++){
                Image m=media.get(i);String name=m.name,type=m.type;
                if(!name.matches("image[0-9]+\\.(png|jpg|jpeg|gif|webp|svg)") || !names.add(name))throw new IOException("Invalid image name");
                String ext=name.substring(name.lastIndexOf('.')+1);String mime="svg".equals(ext)?"image/svg+xml":"image/"+("jpg".equals(ext)?"jpeg":ext);
                if(!mime.equals(type))throw new IOException("Invalid image type");
                if(extensions.add(ext)) types+="<Default Extension=\""+ext+"\" ContentType=\""+mime+"\"/>";
                images.append("<Relationship Id=\"rIdImg").append(i+1).append("\" Type=\"").append(OFFICE_REL).append("image\" Target=\"media/").append(name).append("\"/>");
                put(out,"word/media/"+name,m.bytes);
            }
            put(out,"[Content_Types].xml",types+"</Types>");
            put(out,"_rels/.rels","<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\""+RELS+"\"><Relationship Id=\"rId1\" Type=\""+OFFICE_REL+"officeDocument\" Target=\"word/document.xml\"/></Relationships>");
            if(media.size()>0)put(out,"word/_rels/document.xml.rels",images.append("</Relationships>").toString());
            put(out,"word/document.xml",document);
        }
    }
}
