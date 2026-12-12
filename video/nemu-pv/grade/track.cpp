#include <cstdio>
#include <algorithm>
#include <cmath>
#include <vector>
using namespace std;
constexpr int W=1920,H=1080,S=W*H;
struct Stats{
 int x0=W,x1=0,y0=H,y1=0,n=0; long long x=0,y=0;
 void add(int i,int j){n++;x+=i;y+=j;x0=min(x0,i);x1=max(x1,i);y0=min(y0,j);y1=max(y1,j);}
 void show(FILE *f)const{fprintf(f,",%d,%d,%d,%d,%d,%d,%d",n,x0,x1,y0,y1,int(x/max(1,n)),int(y/max(1,n)));}
};
int main(){
 FILE *in=fopen("pv05.yuv","rb"),*out=fopen("track.csv","wb");
 vector<unsigned char> buf(S*3/2);
 if(!in||!out)return 1;
 for(int f=0;f<2280;f++){
   if(f>=1410&&f<1759){_fseeki64(in,(__int64)S*3/2,SEEK_CUR);continue;}
   if(fread(buf.data(),1,buf.size(),in)!=buf.size())return 2;
   Stats green,magenta,skin;
   for(int y=0;y<H;y+=2)for(int x=0;x<W;x+=2){
    int k=y*W+x,i=S+y/2*(W/2)+x/2;
    int u=buf[i],v=buf[i+S/4],l=buf[k];
    if(l>160&&u<64&&v>105&&v<149)green.add(x,y);
    if(y<870&&v>159&&u>146&&l>105&&l<220)magenta.add(x,y);
    if(l>=222&&l<251&&v>=133&&u>=116&&u<=(f<207?130:125)&&(f>206||x>920))skin.add(x,y);
   }
   fprintf(out,"%d",f);green.show(out);magenta.show(out);skin.show(out);fprintf(out,"\n");
 }
 fclose(in);fclose(out);
}
