"""Build the repository's Roslyn translator into the local working directory."""
import subprocess
import sys
from .layout import TOOLS, WORK


def run(*args):
    artifacts = WORK/'dotnet'
    subprocess.run(['dotnet','build',TOOLS/'cs2ts','--artifacts-path',artifacts,
                    '-c','Release','--nologo','-v','quiet'], stdout=sys.stderr, check=True)
    subprocess.run(['dotnet',artifacts/'bin/cs2ts/release/cs2ts.dll',*args],check=True)
